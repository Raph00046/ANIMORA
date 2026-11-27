"""
Keras (.h5 / .keras) Inference Helper for Animal Companion AR.
Reads a base64 image or file path and outputs JSON prediction using labels.json.
"""

import json
import os
import sys
import numpy as np
from PIL import Image


def load_labels(labels_path):
    with open(labels_path, "r", encoding="utf-8") as f:
        return json.load(f)


def preprocess_image(image_path, input_size=224, normalization="0_to_1"):
    img = Image.open(image_path).convert("RGB")
    img = img.resize((input_size, input_size))
    arr = np.asarray(img, dtype=np.float32)

    if normalization == "-1_to_1":
        arr = (arr / 127.5) - 1.0
    else:
        arr = arr / 255.0

    return np.expand_dims(arr, axis=0)


def main():
    if len(sys.argv) < 4:
        print(json.dumps({"error": "Usage: keras_predict.py <model_path> <labels_path> <image_path>"}))
        sys.exit(1)

    model_path = sys.argv[1]
    labels_path = sys.argv[2]
    image_path = sys.argv[3]

    try:
        import tensorflow as tf
    except ImportError as exc:
        print(json.dumps({"error": f"TensorFlow/Keras belum terpasang di Python: {exc}"}))
        sys.exit(2)

    if not os.path.exists(model_path):
        print(json.dumps({"error": f"File model Keras tidak ditemukan: {model_path}"}))
        sys.exit(3)

    cfg = load_labels(labels_path)
    input_size = int(cfg.get("inputSize", 224))
    normalization = cfg.get("normalization", "0_to_1")
    classes = cfg.get("classes", [])

    model = tf.keras.models.load_model(model_path, compile=False)

    # Infer input size from model if available
    try:
        shape = model.input_shape
        if isinstance(shape, (list, tuple)) and len(shape) >= 3 and shape[1]:
            input_size = int(shape[1])
    except Exception:
        pass

    batch = preprocess_image(image_path, input_size=input_size, normalization=normalization)
    preds = model.predict(batch, verbose=0)[0]
    probs = [float(p) for p in preds]

    best_idx = int(np.argmax(probs))
    best_conf = probs[best_idx] if probs else 0.0

    matched = None
    for cls in classes:
        if cls.get("index") == best_idx:
            matched = cls
            break

    if matched is None and best_idx < len(classes):
        matched = classes[best_idx]

    result = {
        "index": best_idx,
        "key": matched.get("key") if matched else f"class_{best_idx}",
        "label": matched.get("label") if matched else f"Kelas {best_idx}",
        "confidence": best_conf,
        "probabilities": probs,
        "source": "keras_python"
    }
    print(json.dumps(result))


if __name__ == "__main__":
    main()
