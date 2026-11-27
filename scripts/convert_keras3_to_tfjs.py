"""
Converts the Keras 3.15.1 MobileNetV2 8-class animal classifier
(models/keras_raw/best_animal_8class_mobilenetv2.keras/)
into a flattened TensorFlow.js LayersModel (public/models/keras/model.json + group1-shard1of1.bin).

Training-only augmentation layers (RandomFlip, RandomRotation, RandomZoom, RandomContrast)
are stripped, and Rescaling(1/127.5, -1) is handled cleanly via normalization="-1_to_1" in labels.json.
"""

import json
import os
import h5py
import numpy as np


def convert_inbound_nodes(inbound_nodes, name_remap):
    if not inbound_nodes:
        return []
    out_call = []
    first = inbound_nodes[0]
    args = first.get("args", [])
    if not args:
        return []

    arg0 = args[0]
    if isinstance(arg0, list):
        # Multi-input layer like Add
        for item in arg0:
            hist = item["config"]["keras_history"]
            src_name = name_remap.get(hist[0], hist[0])
            out_call.append([src_name, hist[1], hist[2], {}])
    elif isinstance(arg0, dict) and "config" in arg0:
        hist = arg0["config"]["keras_history"]
        src_name = name_remap.get(hist[0], hist[0])
        out_call.append([src_name, hist[1], hist[2], {}])
    return [out_call]


def clean_layer_config(layer_class, cfg):
    if layer_class == "Conv2D":
        return {
            "name": cfg["name"],
            "trainable": bool(cfg.get("trainable", False)),
            "dtype": "float32",
            "filters": int(cfg["filters"]),
            "kernel_size": list(cfg["kernel_size"]),
            "strides": list(cfg["strides"]),
            "padding": cfg["padding"],
            "data_format": cfg.get("data_format", "channels_last"),
            "dilation_rate": list(cfg.get("dilation_rate", [1, 1])),
            "groups": int(cfg.get("groups", 1)),
            "activation": cfg.get("activation", "linear"),
            "use_bias": bool(cfg.get("use_bias", False)),
        }
    if layer_class == "DepthwiseConv2D":
        return {
            "name": cfg["name"],
            "trainable": bool(cfg.get("trainable", False)),
            "dtype": "float32",
            "kernel_size": list(cfg["kernel_size"]),
            "strides": list(cfg["strides"]),
            "padding": cfg["padding"],
            "data_format": cfg.get("data_format", "channels_last"),
            "dilation_rate": list(cfg.get("dilation_rate", [1, 1])),
            "activation": cfg.get("activation", "linear"),
            "use_bias": bool(cfg.get("use_bias", False)),
            "depth_multiplier": int(cfg.get("depth_multiplier", 1)),
        }
    if layer_class == "BatchNormalization":
        raw_axis = cfg.get("axis", -1)
        axis_val = int(raw_axis[0]) if isinstance(raw_axis, list) else int(raw_axis)
        return {
            "name": cfg["name"],
            "trainable": bool(cfg.get("trainable", False)),
            "dtype": "float32",
            "axis": axis_val,
            "momentum": float(cfg.get("momentum", 0.999)),
            "epsilon": float(cfg.get("epsilon", 0.001)),
            "center": bool(cfg.get("center", True)),
            "scale": bool(cfg.get("scale", True)),
        }
    if layer_class == "ReLU":
        return {
            "name": cfg["name"],
            "trainable": bool(cfg.get("trainable", False)),
            "dtype": "float32",
            "max_value": float(cfg["max_value"]) if cfg.get("max_value") is not None else None,
            "negative_slope": float(cfg.get("negative_slope", 0.0)),
            "threshold": float(cfg.get("threshold", 0.0)),
        }
    if layer_class == "ZeroPadding2D":
        return {
            "name": cfg["name"],
            "trainable": bool(cfg.get("trainable", False)),
            "dtype": "float32",
            "padding": cfg["padding"],
            "data_format": cfg.get("data_format", "channels_last"),
        }
    if layer_class == "Add":
        return {
            "name": cfg["name"],
            "trainable": bool(cfg.get("trainable", False)),
            "dtype": "float32",
        }
    if layer_class == "GlobalAveragePooling2D":
        return {
            "name": cfg["name"],
            "trainable": bool(cfg.get("trainable", True)),
            "dtype": "float32",
            "data_format": cfg.get("data_format", "channels_last"),
            "keepdims": bool(cfg.get("keepdims", False)),
        }
    if layer_class == "Dropout":
        return {
            "name": cfg["name"],
            "trainable": bool(cfg.get("trainable", True)),
            "dtype": "float32",
            "rate": float(cfg.get("rate", 0.3)),
            "noise_shape": cfg.get("noise_shape"),
            "seed": cfg.get("seed"),
        }
    if layer_class == "Dense":
        return {
            "name": cfg["name"],
            "trainable": bool(cfg.get("trainable", True)),
            "dtype": "float32",
            "units": int(cfg["units"]),
            "activation": cfg.get("activation", "softmax"),
            "use_bias": bool(cfg.get("use_bias", True)),
        }
    raise ValueError(f"Unsupported layer class: {layer_class}")


def main():
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    raw_dir = os.path.join(base_dir, "models", "keras_raw", "best_animal_8class_mobilenetv2.keras")
    out_dir = os.path.join(base_dir, "public", "models", "keras")
    os.makedirs(out_dir, exist_ok=True)

    with open(os.path.join(raw_dir, "config.json"), "r", encoding="utf-8") as f:
        keras_cfg = json.load(f)

    h5 = h5py.File(os.path.join(raw_dir, "model.weights.h5"), "r")

    top_layers = keras_cfg["config"]["layers"]
    mnet_layer = next(l for l in top_layers if l["name"] == "mobilenetv2_1.00_224")
    gap_layer = next(l for l in top_layers if l["name"] == "global_average_pooling2d")
    drop_layer = next(l for l in top_layers if l["name"] == "dropout")
    dense_layer = next(l for l in top_layers if l["name"] == "animal_predictions")

    tfjs_layers = [
        {
            "class_name": "InputLayer",
            "config": {
                "batch_input_shape": [None, 224, 224, 3],
                "dtype": "float32",
                "sparse": False,
                "name": "input_1",
            },
            "name": "input_1",
            "inbound_nodes": [],
        }
    ]

    # Map mobilenetv2 input_layer -> input_1, and mobilenetv2_1.00_224 -> out_relu
    mnet_remap = {"input_layer": "input_1"}
    top_remap = {"mobilenetv2_1.00_224": "out_relu"}

    weights_specs = []
    weight_arrays = []

    conv_idx = 0
    dw_idx = 0
    bn_idx = 0

    def add_weight(name, arr):
        arr_f32 = np.asarray(arr, dtype=np.float32)
        weights_specs.append({
            "name": name,
            "shape": list(arr_f32.shape),
            "dtype": "float32",
        })
        weight_arrays.append(arr_f32.tobytes(order="C"))

    for layer in mnet_layer["config"]["layers"]:
        cls_name = layer["class_name"]
        if cls_name == "InputLayer":
            continue

        l_name = layer["name"]
        cleaned_cfg = clean_layer_config(cls_name, layer["config"])
        inbound = convert_inbound_nodes(layer.get("inbound_nodes", []), mnet_remap)

        tfjs_layers.append({
            "class_name": cls_name,
            "config": cleaned_cfg,
            "name": l_name,
            "inbound_nodes": inbound,
        })

        if cls_name == "Conv2D":
            h5_key = "conv2d" if conv_idx == 0 else f"conv2d_{conv_idx}"
            conv_idx += 1
            kernel = h5[f"layers/functional/layers/{h5_key}/vars/0"][:]
            add_weight(f"{l_name}/kernel", kernel)
            if cleaned_cfg["use_bias"]:
                bias = h5[f"layers/functional/layers/{h5_key}/vars/1"][:]
                add_weight(f"{l_name}/bias", bias)
        elif cls_name == "DepthwiseConv2D":
            h5_key = "depthwise_conv2d" if dw_idx == 0 else f"depthwise_conv2d_{dw_idx}"
            dw_idx += 1
            dw_kernel = h5[f"layers/functional/layers/{h5_key}/vars/0"][:]
            add_weight(f"{l_name}/depthwise_kernel", dw_kernel)
            if cleaned_cfg["use_bias"]:
                bias = h5[f"layers/functional/layers/{h5_key}/vars/1"][:]
                add_weight(f"{l_name}/bias", bias)
        elif cls_name == "BatchNormalization":
            h5_key = "batch_normalization" if bn_idx == 0 else f"batch_normalization_{bn_idx}"
            bn_idx += 1
            gamma = h5[f"layers/functional/layers/{h5_key}/vars/0"][:]
            beta = h5[f"layers/functional/layers/{h5_key}/vars/1"][:]
            moving_mean = h5[f"layers/functional/layers/{h5_key}/vars/2"][:]
            moving_var = h5[f"layers/functional/layers/{h5_key}/vars/3"][:]
            add_weight(f"{l_name}/gamma", gamma)
            add_weight(f"{l_name}/beta", beta)
            add_weight(f"{l_name}/moving_mean", moving_mean)
            add_weight(f"{l_name}/moving_variance", moving_var)

    # Append head layers: GlobalAveragePooling2D -> Dropout -> Dense
    for head_layer in (gap_layer, drop_layer, dense_layer):
        cls_name = head_layer["class_name"]
        l_name = head_layer["name"]
        cleaned_cfg = clean_layer_config(cls_name, head_layer["config"])
        inbound = convert_inbound_nodes(head_layer.get("inbound_nodes", []), top_remap)
        tfjs_layers.append({
            "class_name": cls_name,
            "config": cleaned_cfg,
            "name": l_name,
            "inbound_nodes": inbound,
        })

    dense_kernel = h5["layers/dense/vars/0"][:]
    dense_bias = h5["layers/dense/vars/1"][:]
    add_weight("animal_predictions/kernel", dense_kernel)
    add_weight("animal_predictions/bias", dense_bias)

    h5.close()

    shard_name = "group1-shard1of1.bin"
    bin_path = os.path.join(out_dir, shard_name)
    with open(bin_path, "wb") as bf:
        for chunk in weight_arrays:
            bf.write(chunk)

    model_json = {
        "format": "layers-model",
        "generatedBy": "keras v3.15.1",
        "convertedBy": "Animal Companion AR MobileNetV2 Converter",
        "modelTopology": {
            "keras_version": "2.15.0",
            "backend": "tensorflow",
            "model_config": {
                "class_name": "Functional",
                "config": {
                    "name": "animal_8class_mobilenetv2",
                    "layers": tfjs_layers,
                    "input_layers": [["input_1", 0, 0]],
                    "output_layers": [["animal_predictions", 0, 0]],
                },
            },
        },
        "weightsManifest": [
            {
                "paths": [shard_name],
                "weights": weights_specs,
            }
        ],
    }

    model_json_path = os.path.join(out_dir, "model.json")
    with open(model_json_path, "w", encoding="utf-8") as mf:
        json.dump(model_json, mf)

    total_bytes = os.path.getsize(bin_path)
    print(f"Converted successfully!")
    print(f"  model.json : {model_json_path} ({len(tfjs_layers)} layers)")
    print(f"  weights    : {bin_path} ({total_bytes / (1024*1024):.2f} MB, {len(weights_specs)} tensors)")


if __name__ == "__main__":
    main()
