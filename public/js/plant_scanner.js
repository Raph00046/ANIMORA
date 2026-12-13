import { stateFetch } from './db.js';
export class PlantScanner {
  constructor(app) {
    this.app=app; this.generation=0; this.busy=false;
    this.panel=document.getElementById('plant-progress-panel');
    this.status=document.getElementById('plant-status');
    this.modal=document.getElementById('plant-modal'); this.result=document.getElementById('plant-result');
    document.getElementById('plant-close').onclick=()=>{this.modal.classList.add('hidden');this.cooldownUntil=Date.now()+3500;app.scannerDetector.resumeScanning();};
  }
  active(g){return g===this.generation && this.app.currentPage==='scanner' && this.app.exploration?.gameMode==='explore';}
  stop(){this.generation++;clearTimeout(this.timer);this.controller?.abort();this.modal.classList.add('hidden');this.panel.hidden=true;}
  start(){this.stop();const g=this.generation;const tick=async()=>{
    if(!this.active(g))return;
    const d=this.app.scannerDetector;
    if(Date.now()>=(this.cooldownUntil||0)&&!document.hidden&&!this.busy&&!this.app.sharedUpload&&!d.uploading&&!d.isLocked&&d.isScanning&&d.guardReady&&d.videoElement.readyState>=2&&!d.currentDetection?.isHuman){
      const cameraGeneration=d.generation;
      try{await this.scan(d.videoElement,g,()=>d.generation===cameraGeneration&&!d.isLocked&&!this.app.sharedUpload&&!d.currentDetection?.isHuman);}catch(e){console.warn('[OCR]',e.message);}
    }
    if(this.active(g))this.timer=setTimeout(tick,1800+Math.random()*400);
  };this.timer=setTimeout(tick,1200);}
  async request(endpoint,imageBase64){
    const r=await stateFetch('/api/ocr/'+endpoint,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({imageBase64}),signal:AbortSignal.any([this.controller.signal,AbortSignal.timeout(20000)])});
    if(r.status===401)window.dispatchEvent(new Event('animora-session-expired'));
    if(r.status===429)this.cooldownUntil=Date.now()+Math.max(1000,(Number(r.headers.get('Retry-After'))||1)*1000)+Math.random()*500;
    if(!r.ok)throw new Error('OCR HTTP '+r.status);
    return r.json();
  }
  async scan(source,g,valid=()=>true){
    if(this.busy||!this.active(g))return false;
    const d=this.app.scannerDetector;this.busy=true;d.ocrBusy=true;this.controller=new AbortController();
    try{
      const deadline=Date.now()+22000;
      while(d.inferenceInFlight){if(!this.active(g)||!valid()||Date.now()>deadline)return false;await new Promise(r=>setTimeout(r,50));}
      if(!this.active(g)||!valid())return false;
      const w=source.videoWidth||source.width,h=source.videoHeight||source.height;
      if(!w||!h)return false;
      const canvas=document.createElement('canvas'),scale=Math.min(1,1280/Math.max(w,h));
      canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
      canvas.getContext('2d').drawImage(source,0,0,canvas.width,canvas.height);
      let imageBase64=canvas.toDataURL('image/jpeg',.90);
      if(imageBase64.length>2796200)imageBase64=canvas.toDataURL('image/jpeg',.70);
      const detected=await this.request('detect',imageBase64);
      if(!this.active(g)||!valid()||!detected.text_detected)return false;
      this.status.textContent='Membaca tulisan...';this.panel.hidden=false;
      const recognized=await this.request('recognize',imageBase64);
      const plant=recognized.plant;
      if(!this.active(g)||!valid()||!recognized.matched||!plant||this.app.scanRecordingInFlight)return false;
      d.resumeScanning();d.isLocked=true;const lockGeneration=d.generation;this.app.scanRecordingInFlight=true;
      try{
        const r=await stateFetch('/api/exploration/plant-scan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({itemKey:plant.key}),signal:AbortSignal.timeout(15000)});
        if(r.status===401){window.dispatchEvent(new Event('animora-session-expired'));return false;}
        const result=await r.json();if(!this.active(g)||d.generation!==lockGeneration)return false;
        if(!r.ok||!result.allowed)throw new Error(result.error||'Koleksi gagal disimpan');
        this.app.applyExplorationState(result.exploration,result.nesamateSync,result.nesamateReturnUrl);this.result.replaceChildren();const title=document.createElement('h2');title.textContent=plant.name;const latin=document.createElement('i');latin.textContent=plant.latin;const fallback=document.createElement('p');fallback.textContent='Infografis sedang disiapkan.';const img=document.createElement('img');img.alt='Infografis '+plant.name;img.hidden=true;img.onload=()=>{img.hidden=false;fallback.hidden=true;};img.onerror=()=>{img.hidden=true;fallback.hidden=false;};this.result.append(title,latin,img,fallback);img.src=plant.image;this.modal.classList.remove('hidden');
        return true;
      }catch(e){if(this.active(g)&&d.generation===lockGeneration)d.resumeScanning();throw e;}finally{this.app.scanRecordingInFlight=false;}
    }finally{this.busy=false;d.ocrBusy=false;this.panel.hidden=true;}
  }
  async photo(file){const g=this.generation;while(this.busy&&this.active(g))await new Promise(r=>setTimeout(r,100));if(!this.active(g))return false;if(file.size>25*1024*1024)throw new Error('Foto maksimal 25 MB');const bitmap=await createImageBitmap(file);const d=this.app.scannerDetector,gen=d.generation;try{return await this.scan(bitmap,g,()=>d.generation===gen&&this.app.sharedUpload);}finally{bitmap.close();}}
}
