import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';

const el=id=>document.getElementById(id);
async function start(){
  const manifest=await fetch('./manifest.json').then(r=>r.json());
  const asset=await new GLTFLoader().loadAsync('./Aster.glb');
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(32,1,.02,20);
  const renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));el('stage').append(renderer.domElement);
  scene.add(asset.scene);const controls=new OrbitControls(camera,renderer.domElement);
  renderer.domElement.style.touchAction='pan-y';controls.enablePan=false;controls.minDistance=1;controls.maxDistance=5;
  function view(angle=0){controls.target.set(-.035,.71,0);camera.position.set(-.035+2.9*Math.sin(angle),.79,2.9*Math.cos(angle));controls.update()}
  view();el('reset').onclick=()=>view();
  const mixer=new THREE.AnimationMixer(asset.scene);let active,paused=false;
  const actions=new Map(asset.animations.map(c=>[c.name,mixer.clipAction(c)]));
  function play(name){
    active?.stop();active=actions.get(name);active.reset();
    const meta=manifest.actions.find(a=>a.id===name);
    active.setLoop(meta.loop?THREE.LoopRepeat:THREE.LoopOnce,meta.loop?Infinity:1);
    active.clampWhenFinished=true;active.play();mixer.update(0);
    for(const b of el('actions').children)b.setAttribute('aria-pressed',String(b.textContent===name));
    el('status').textContent=name+' · '+meta.durationSeconds+' s';
  }
  mixer.addEventListener('finished',()=>play('Idle'));
  for(const n of actions.keys()){const b=document.createElement('button');b.textContent=n;b.onclick=()=>play(n);el('actions').append(b)}
  for(const slot of manifest.equipment.slots.filter(s=>s.supported)){
    const b=document.createElement('button');b.textContent=({'main-hand':'Staff',headgear:'Hood',vestment:'Cloak'})[slot.id];
    b.setAttribute('aria-pressed','true');b.onclick=()=>{const on=b.getAttribute('aria-pressed')!=='true';b.setAttribute('aria-pressed',String(on));for(const n of slot.roots)asset.scene.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(n)).visible=on};el('gear').append(b);
  }
  const grip=asset.scene.getObjectByName('StaffSocket'),hand=grip.parent,back=asset.scene.getObjectByName('Back');
  const gripPosition=grip.position.clone(),gripRotation=grip.quaternion.clone();
  const stow=document.createElement('button');stow.textContent='Stow staff';stow.setAttribute('aria-pressed','false');
  stow.onclick=()=>{const stowed=grip.parent===hand;if(stowed){back.add(grip);grip.position.set(.04,-.17,-.10);grip.rotation.set(-.48,0,-.50)}else{hand.add(grip);grip.position.copy(gripPosition);grip.quaternion.copy(gripRotation)}stow.setAttribute('aria-pressed',String(stowed));stow.textContent=stowed?'Equip staff':'Stow staff'};
  el('gear').append(stow);
  el('pause').onclick=()=>{paused=!paused;el('pause').textContent=paused?'Play':'Pause'};
  el('restart').onclick=()=>play(active.getClip().name);
  const resize=new ResizeObserver(()=>{const w=el('stage').clientWidth,h=el('stage').clientHeight;camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false)});resize.observe(el('stage'));
  let last=performance.now();function frame(now){const dt=Math.min(.1,(now-last)/1000);last=now;if(!paused)mixer.update(dt);renderer.render(scene,camera)}
  play('Idle');el('fallback').hidden=true;el('fallback').style.display='none';renderer.setAnimationLoop(frame);
  window.mageReview={view,pose(name,time){play(name);active.time=time;mixer.update(0);renderer.render(scene,camera)},snapshot(){renderer.render(scene,camera);return renderer.domElement.toDataURL()},get action(){return active.getClip().name},get scene(){return asset.scene},get state(){return {id:manifest.id,status:manifest.status,paused,yaw:controls.getAzimuthalAngle(),time:active.time,action:active.getClip().name,staffParent:grip.parent.name,visible:manifest.equipment.slots.filter(s=>s.supported && s.roots.every(n=>asset.scene.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(n)).visible)).map(s=>s.id)}}};
  window.addEventListener('pagehide',e=>{if(e.persisted)return;renderer.setAnimationLoop(null);resize.disconnect();controls.dispose();mixer.stopAllAction();mixer.uncacheRoot(asset.scene);const mats=new Set(),textures=new Set();asset.scene.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material)mats.add(o.material);if(o.skeleton)o.skeleton.dispose()});for(const m of mats){if(m.map)textures.add(m.map);m.dispose()}for(const t of textures)t.dispose();renderer.dispose()},{once:true});
}
start().catch(()=>{el('status').textContent='The interactive model could not load. Use the download link to open the GLB.'});
