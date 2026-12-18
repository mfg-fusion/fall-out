'use strict';
const $=s=>document.querySelector(s), A='assets/', app=$('#app'),modal=$('#modal');
const esc=s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const rnd=(a,b)=>a+Math.floor(Math.random()*(b-a+1)),shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){let j=rnd(0,i);[a[i],a[j]]=[a[j],a[i]]}return a}, norm=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const profiles={'084207713':'Valentin','084207714':'Gwladys','084207715':'Survivant'};const prefix='p84v65-test:', read=(k,d)=>{try{return JSON.parse(localStorage.getItem(prefix+k))??d}catch{return d}},write=(k,v)=>{try{localStorage.setItem(prefix+k,JSON.stringify(v))}catch(e){if(!storageWarn){storageWarn=true;alert('Sauvegarde indisponible : vérifiez les réglages du navigateur.')}}};let storageWarn=false,collectionOnly=false;
let lastRenderKey='';
let S=null,profile=null,view='title',current=null,variant=null,gameUi={},audio=null,interval=null,stamp=null,toastTimer=null,showHot=false,selectedTab='STAT',introIndex=0,returnView='room';

// V6.8.4 — musique contextuelle, indépendante des sauvegardes et des enregistrements.
const musicTracks={
  boss:'0012_boss.mp3',puzzle:'0013_enigmes.mp3',explore:'0014_exploration.mp3',
  ending:'0015_denouement.mp3',combat:'0016_combats.mp3',intro:'0017_introduction.mp3'
};
const musicTitles={boss:'Boss final',puzzle:'Énigmes',explore:'Exploration',ending:'Dénouement',combat:'Combat',intro:'Introduction'};
const musicStored=read('music-settings',{});
let musicEnabled=musicStored.enabled!==false;
let musicVolume=Number.isFinite(musicStored.volume)?Math.max(0,Math.min(1,musicStored.volume)):.35;
let musicUnlocked=false,musicKey=null,musicPending=false,musicFailed=false,musicNeedsGesture=false,musicPlayId=0,dialogueMusicRole='explore',dialogueRadioSilent=false,voiceFromModal=false;
const musicPlayer=new Audio();
musicPlayer.preload='none';
musicPlayer.loop=true;
musicPlayer.muted=true;
musicPlayer.volume=musicVolume;
const musicEffectBlocks=new Set();
function isRadioScene(){
  return (view==='puzzle'&&(currentPuzzle==='radio'||variant?.radio===true))||
    (view==='dialogue'&&dialogueRadioSilent);
}
// Signal de syntonisation : transmission enregistrée, bruit filtré et porteuse en temps réel.
// Seul l'écran radio peut produire ce son, jamais l'exploration ni la transmission.
let radioEngine=null,radioSoundEnabled=true,radioNeedsGesture=false;
function radioPuzzleActive(){
  return view==='puzzle'&&currentPuzzle==='radio'&&variant?.radio===true&&
    Array.isArray(gameUi.vals)&&!!S&&!S.done?.radio;
}
function radioMaySound(){
  return radioPuzzleActive()&&radioSoundEnabled&&!document.hidden&&!modal.open&&!musicForegroundActive();
}
function radioSetParam(param,value,ctx,smooth=true){
  param.cancelScheduledValues(ctx.currentTime);
  if(smooth)param.setTargetAtTime(value,ctx.currentTime,.045);
  else param.setValueAtTime(value,ctx.currentTime);
}
function radioControls(){
  const button=$('#radioSoundToggle');
  if(button&&radioPuzzleActive()){
    const playing=radioSoundEnabled&&radioEngine?.ctx.state==='running';
    button.textContent=playing?'Couper le signal sonore':'Activer le signal sonore';
    button.setAttribute('aria-pressed',String(playing));
    const status=$('#radioVoiceStatus');
    if(status)status.textContent=radioEngine?.voiceState==='error'?'Transmission audio indisponible. Réactivez le signal pour réessayer.':radioEngine?.voiceState==='loading'?'Chargement de la transmission…':'';
  }
}
function radioLevels(){
  if(!radioEngine)return;
  const r=radioEngine,c=r.ctx;
  if(c.state==='closed')return;
  if(!radioMaySound()){radioSetParam(r.master.gain,0,c,false);return}
  const [f,g]=gameUi.vals,[tf,tg]=variant.target;
  const strength=Math.max(0,1-Math.abs(f-tf)*.02);
  const interference=Math.min(1,Math.abs(g-tg)*.03);
  // Plus la fréquence est proche, plus la porteuse émerge. Le gain règle les parasites.
  radioSetParam(r.hiss.gain,.16*(1-strength*(1-interference)),c);
  radioSetParam(r.tone.gain,.015*strength*(1-.8*strength)*(1-interference),c);
  // Une véritable transmission devient audible avec la fréquence et intelligible avec le gain.
  radioSetParam(r.voiceGain.gain,1.2*Math.pow(strength,1.8)*(1-.65*interference),c);
  radioSetParam(r.voiceFilter.frequency,650+5850*strength*(1-.8*interference),c);
  radioSetParam(r.osc.frequency,640+Math.max(-120,Math.min(120,(f-tf)*2)),c);
  radioSetParam(r.master.gain,.75,c);
}
function stopRadioSound(){
  const r=radioEngine;
  radioEngine=null;radioNeedsGesture=false;
  if(r){
    try{radioSetParam(r.master.gain,0,r.ctx,false)}catch{}
    try{r.noise.stop()}catch{}
    try{r.osc.stop()}catch{}
    try{r.voiceSource?.stop()}catch{}
    try{r.voiceAbort?.abort()}catch{}
    try{r.ctx.close().catch(()=>{})}catch{}
  }
}
function createRadioEngine(){
  const Context=window.AudioContext||window.webkitAudioContext;
  if(!Context)return null;
  let c;
  try{
    c=new Context();
    const master=c.createGain(),hiss=c.createGain(),tone=c.createGain(),voiceGain=c.createGain(),voiceFilter=c.createBiquadFilter();
    master.gain.value=0;hiss.gain.value=0;tone.gain.value=0;voiceGain.gain.value=0;voiceFilter.type='lowpass';voiceFilter.frequency.value=650;voiceFilter.Q.value=.7;
    const buffer=c.createBuffer(1,Math.round(c.sampleRate*2),c.sampleRate);
    const data=buffer.getChannelData(0);
    for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1;
    const noise=c.createBufferSource(),filter=c.createBiquadFilter(),osc=c.createOscillator();
    noise.buffer=buffer;noise.loop=true;filter.type='bandpass';filter.frequency.value=1650;filter.Q.value=.65;
    osc.type='sine';osc.frequency.value=640;
    noise.connect(filter);filter.connect(hiss);hiss.connect(master);
    osc.connect(tone);tone.connect(master);
    voiceFilter.connect(voiceGain);voiceGain.connect(master);master.connect(c.destination);
    const r={ctx:c,master,hiss,tone,noise,osc,voiceGain,voiceFilter,voiceSource:null,voiceState:'idle',voiceAbort:null};
    noise.start();osc.start();
    c.onstatechange=()=>{if(radioEngine===r){radioLevels();radioControls()}};
    return r;
  }catch{try{c?.close().catch(()=>{})}catch{};return null}
}
async function radioLoadVoice(r){
  if(r.voiceState==='loading'||r.voiceState==='ready')return;
  r.voiceState='loading';radioControls();
  try{
    r.voiceAbort=typeof AbortController==='function'?new AbortController():null;
    const response=await fetch(A+'ai_01.mp3',r.voiceAbort?{signal:r.voiceAbort.signal}:{});
    if(!response.ok)throw new Error('Transmission absente');
    const bytes=await response.arrayBuffer();
    if(radioEngine!==r||r.ctx.state==='closed')return;
    const buffer=await r.ctx.decodeAudioData(bytes);
    if(radioEngine!==r||r.ctx.state==='closed')return;
    const source=r.ctx.createBufferSource();
    source.buffer=buffer;source.loop=true;source.connect(r.voiceFilter);
    r.voiceSource=source;r.voiceState='ready';
    radioLevels();source.start();radioControls();
  }catch{
    if(radioEngine===r){r.voiceState='error';radioControls()}
  }finally{r.voiceAbort=null}
}
function syncRadioSound(gesture=false){
  if(!radioPuzzleActive()||document.hidden){stopRadioSound();radioControls();return}
  if(!radioMaySound()){radioLevels();radioControls();return}
  // Aucun audio de la bande-son ne doit se superposer à la radio.
  musicPause();
  if(!radioEngine&&(!radioNeedsGesture||gesture)){
    radioEngine=createRadioEngine();if(!radioEngine)radioNeedsGesture=true;
  }
  const r=radioEngine;
  if(r){
    if(r.voiceState==='idle'||(gesture&&r.voiceState==='error'))radioLoadVoice(r);
    radioLevels();
    if(r.ctx.state==='running')radioNeedsGesture=false;
    else if(!radioNeedsGesture||gesture){
      radioNeedsGesture=true;
      try{r.ctx.resume().then(()=>{if(radioEngine===r){radioNeedsGesture=r.ctx.state!=='running';radioLevels();radioControls()}}).catch(()=>{})}catch{}
    }
  }
  radioControls();
}
function toggleRadioSound(){
  radioSoundEnabled=!(radioSoundEnabled&&radioEngine?.ctx.state==='running');
  syncRadioSound(true);
}
function onRadioGesture(){
  if(radioPuzzleActive()&&radioSoundEnabled&&radioEngine?.ctx.state!=='running')syncRadioSound(true);
}

function musicRole(){
  if(isRadioScene())return null;
  if(view==='intro')return null; // La cinématique dispose de son propre son.
  if(view==='ending')return 'ending';
  if(view==='puzzle'){
    if(variant?.kind==='combat')return variant.boss||currentPuzzle==='boss'?'boss':'combat';
    return 'puzzle';
  }
  if(view==='choice'||view==='technology')return 'puzzle';
  if(view==='dialogue')return dialogueMusicRole;
  if(view==='room'||view==='panel')return 'explore';
  return 'intro';
}
function musicForegroundActive(){
  return !!audio||musicEffectBlocks.size>0||[...document.querySelectorAll('audio,video')].some(m=>m!==musicPlayer&&!m.paused&&!m.ended);
}
function musicMayPlay(){
  return musicEnabled&&musicUnlocked&&!!musicRole()&&!document.hidden&&!musicForegroundActive();
}
function musicPause(){
  // Silence immédiat, même si une demande de lecture est encore en cours.
  musicPlayer.muted=true;
  if(!musicPlayer.paused||musicPending){musicPlayId++;musicPending=false;musicPlayer.pause()}
}
function updateMusicControls(){
  const blocked=musicForegroundActive()||view==='intro',radioSilent=isRadioScene();
  document.querySelectorAll('[data-music-toggle]').forEach(b=>{
    b.textContent=musicEnabled?'Couper la musique':'Réactiver la musique';
    b.setAttribute('aria-pressed',String(musicEnabled));
  });
  document.querySelectorAll('[data-music-icon]').forEach(b=>{
    b.textContent=musicEnabled?'♫':'♫ ×';
    b.setAttribute('aria-label',musicEnabled?'Réglages de la musique, activée':'Réglages de la musique, coupée');
  });
  document.querySelectorAll('[data-music-volume]').forEach(b=>{if(document.activeElement!==b)b.value=Math.round(musicVolume*100)});
  document.querySelectorAll('[data-music-status]').forEach(b=>{
    b.textContent=!musicEnabled?'Désactivée':radioSilent?'En pause : signal radio':blocked?'En pause : autre audio':!musicUnlocked?'Démarre après votre premier appui':musicFailed?'Audio indisponible · réessayez':musicTitles[musicRole()]||'En pause';
  });
}
function syncMusic(){
  syncRadioSound();
  const role=musicRole();
  if(!musicMayPlay()){
    musicPause();updateMusicControls();return;
  }
  if(musicKey!==role){
    musicPause();musicKey=role;musicFailed=false;
    musicPlayer.src=A+'music/'+musicTracks[role];
  }
  musicPlayer.volume=musicVolume;
  musicPlayer.loop=true;
  musicPlayer.muted=false;
  const ended=musicPlayer.ended;
  if(ended){try{musicPlayer.currentTime=0}catch{}}
  if((musicPlayer.paused||ended)&&!musicPending&&!musicFailed&&!musicNeedsGesture){
    musicPending=true;
    const requestedRole=role,attempt=++musicPlayId;
    try{
      const play=musicPlayer.play();
      Promise.resolve(play).then(()=>{
        if(attempt!==musicPlayId){if(!musicMayPlay())musicPause();return}
        musicPending=false;
        if(!musicMayPlay()||musicRole()!==requestedRole)syncMusic();
        else updateMusicControls();
      }).catch(e=>{
        if(attempt!==musicPlayId)return;
        musicPending=false;
        if(e?.name==='NotSupportedError')musicFailed=true;
        if(e?.name==='NotAllowedError')musicNeedsGesture=true;
        updateMusicControls();
        if(e?.name==='AbortError'&&musicEnabled&&!document.hidden&&!musicForegroundActive()&&musicRole())queueMicrotask(syncMusic);
      });
    }catch{musicPending=false}
  }
  updateMusicControls();
}
// Si le lecteur se relance en retard, il reste muet dans les scènes d'écoute.
for(const ev of ['play','playing']){
  musicPlayer.addEventListener(ev,()=>{if(!musicMayPlay())musicPause()});
}
musicPlayer.addEventListener('error',()=>{musicPending=false;musicFailed=true;updateMusicControls()});
// Boucle native + redémarrage explicite pour les lecteurs qui s'arrêtent en fin de piste.
musicPlayer.addEventListener('ended',()=>{
  musicPlayId++;musicPending=false;
  try{musicPlayer.currentTime=0}catch{}
  syncMusic();
});
// Surveille les pauses inattendues sans contourner les permissions de lecture
// ni les silences prévus pendant les voix, effets, vidéos et le signal parasite.
function maintainMusicLoop(){
  if(!musicMayPlay()){
    if(!musicPlayer.muted||!musicPlayer.paused||musicPending)musicPause();
    return;
  }
  if(musicFailed||musicNeedsGesture||musicPending)return;
  if(musicPlayer.ended||musicPlayer.paused||musicPlayer.muted||!musicPlayer.loop)syncMusic();
}
setInterval(maintainMusicLoop,1500);
function musicGesture(){
  musicNeedsGesture=false;
  if(!musicUnlocked||musicFailed){musicUnlocked=true;if(musicFailed){musicFailed=false;musicKey=null}syncMusic()}
  else if(musicEnabled&&musicPlayer.paused&&!musicForegroundActive())syncMusic();
}
document.addEventListener('click',e=>{
  if(e.target.closest?.('#radioSoundToggle'))return;
  if(!e.target.closest?.('[data-music-toggle]'))musicGesture();
  onRadioGesture();
},{capture:true});
function musicToggle(){
  musicEnabled=!musicEnabled;musicUnlocked=true;musicFailed=false;musicNeedsGesture=false;
  write('music-settings',{enabled:musicEnabled,volume:musicVolume});syncMusic();
}
function setMusicVolume(value){
  musicVolume=Math.max(0,Math.min(1,Number(value)/100));musicUnlocked=true;musicNeedsGesture=false;
  write('music-settings',{enabled:musicEnabled,volume:musicVolume});syncMusic();
}
function musicControl(){
  return `<details class="music-control"><summary data-music-icon aria-label="Réglages de la musique" title="Musique">${musicEnabled?'♫':'♫ ×'}</summary><div class="music-options"><small data-music-status aria-live="polite"></small><button type="button" class="wide" data-music-toggle aria-pressed="${musicEnabled}" onclick="musicToggle()">${musicEnabled?'Couper la musique':'Réactiver la musique'}</button><label>Volume de la musique<input data-music-volume type="range" min="0" max="100" step="5" value="${Math.round(musicVolume*100)}" oninput="setMusicVolume(this.value)"></label></div></details>`;
}
function blockMusicForEffect(){
  const token={};musicEffectBlocks.add(token);musicPause();syncRadioSound();updateMusicControls();
  let released=false;
  return ()=>{if(released)return;released=true;musicEffectBlocks.delete(token);syncMusic()};
}
// Protection des éventuels lecteurs HTML actuels et futurs. Les dialogues passent aussi
// par playSequence, qui coupe la musique avant même de demander la lecture.
for(const ev of ['play','playing','pause','ended','error','emptied']){
  document.addEventListener(ev,e=>{
    if(e.target instanceof HTMLMediaElement&&e.target!==musicPlayer){
      if(ev==='play'||ev==='playing')musicPause();
      syncMusic();
    }
  },true);
}
modal.addEventListener('close',()=>{if(voiceFromModal&&!modal.open)stopAudio();syncRadioSound()});

const chapters=['I · Le signal','II · Les vestiges','III · L’expérience interdite','IV · Le mensonge','V · Le Protocole 84'];
const endings=[['La liberté au prix du sacrifice','Le Protocole 84 est détruit. Daniel Mercer disparaît avec lui. Aucun autre résident ne subira son destin.'],['La seconde chance','Daniel Mercer est libéré dans un corps synthétique. Le système est neutralisé. Après 210 ans, l’abri retrouve le silence.'],['L’héritier de Vault-Tec','Le réseau vous obéit désormais. Vous avez le pouvoir de repousser la mort. Les terres désolées ont-elles trouvé leur sauveur ou leur prochain tyran ?'],['Le résident 85','Votre conscience rejoint le réseau. Quelque part, une nouvelle transmission attire un autre voyageur. L’histoire recommence.']];
const achievements=[['contact','Premier contact','Capter le signal.','Bronze'],['hack','Accès administrateur','Réussir un piratage.','Bronze'],['decode','Cryptologue','Décoder un message.','Bronze'],['vault','Bienvenue à la maison','Entrer dans l’abri.','Bronze'],['fusion','Que la lumière soit','Réalimenter l’abri.','Bronze'],['archive','Autorisation spéciale','Ouvrir les archives.','Bronze'],['holo','Mémoire magnétique','Lire les trois holobandes.','Argent'],['med','Le dernier patient','Identifier le survivant.','Bronze'],['ghost','Fantôme de l’abri','Réussir l’infiltration sans alerte.','Argent'],['robot','Ferrailleur','Vaincre un robot.','Bronze'],['mutant','Chasseur de mutants','Vaincre le mutant.','Argent'],['factory','Une tournée générale','Réparer l’usine.','Argent'],['trade','Bon marché','Terminer la mission du marchand.','Argent'],['atlas','Arsenal Atlas','Récupérer l’armure.','Argent'],['secret','Cartographe','Trouver le site secret.','Argent'],['mercer','L’âme d’une machine','Sauvegarder Daniel.','Or'],['rich','Capitaliste du désert','Finir avec 15 capsules ou plus.','Argent'],['near','Au bord du gouffre','Gagner un combat avec 1 à 4 PV.','Argent'],['alive','Survivant de l’extrême','Finir sans mourir.','Or'],['nohint','Génie des terres désolées','Finir sans indice.','Or'],['fast','Plus rapide que l’apocalypse','Finir en moins de 90 minutes actives.','Or'],['documents','Les secrets de Vault-Tec','Consulter tous les dossiers clés.','Or'],['end1','Le prix de la liberté','Fin : sacrifice.','Argent'],['end2','Une seconde chance','Fin : sauvetage.','Or'],['all','Maître des terres désolées','Obtenir les quatre fins.','Platine']];
// Ordered route; optional tasks stay available. Every required gate has a free solution.
const rooms=[
{id:'gas',ch:0,name:'Station-service Red Rocket',img:'gas',req:[],p:['radio','hack','cipher'],desc:'Un signal faible traverse les parasites. Fouillez le bureau, la radio et les rangements.',hot:[['radio',44,43,17,13],['hack',2,45,33,26],['medkit',63,34,15,14],['locker',79,23,20,50],['poster',50,14,24,25],['cup',10,68,12,10],['mapnote',26,69,26,10]]},
{id:'merchant',ch:0,name:'Marchand itinérant',img:'merchant',req:['cipher'],p:[],desc:'Un commerce improvisé. Rien n’est gratuit, mais aucun achat n’est obligatoire.',hot:[]},
{id:'gate',ch:0,name:'Entrée de l’Abri 84',img:'gate',req:['radio','hack','cipher'],p:['gate'],desc:'La porte est verrouillée. Le lecteur de carte et la console attendent une autorisation.',hot:[['gate',7,49,17,21],['gate',77,46,22,22],['intercom',3,29,16,19],['hydraulic',69,20,14,34]]},
{id:'generator',ch:1,name:'Salle des générateurs',img:'generator',req:['gate'],p:['fusion','power'],desc:'L’alimentation principale est coupée. Le cœur du générateur manque.',hot:[['fusion',25,24,37,27],['power',67,26,32,25],['power',0,19,17,27],['tools',0,54,18,19],['powernote',26,69,53,15]]},
{id:'dorm',ch:1,name:'Dortoirs',img:'dorm',req:['power'],p:['timeline'],desc:'Les affaires des résidents ont été abandonnées. Les quatre casiers recèlent des témoignages.',hot:[['timeline',58,28,40,36],['calendar',40,28,16,13],['vent',72,8,25,15],['family',38,74,40,18]]},
{id:'office',ch:1,name:'Bureau du superviseur',img:'office',req:['power'],p:['holo1','safe'],desc:'Le docteur Harrison a laissé un enregistrement. Les autorisations du superviseur sont encore actives.',hot:[['safe',76,22,23,24],['holo1',44,39,19,10],['safe',22,34,20,13],['officeDoc',25,59,48,23],['doctorPhoto',50,67,18,12],['monitor',23,13,31,20]]},
{id:'maintenance',ch:1,name:'Salle de maintenance',img:'maintenance',req:['power'],p:['anomaly'],desc:'Le plan officiel et les relevés électriques semblent incohérents.',hot:[['anomaly',32,15,47,25],['anomaly',27,42,30,20],['anomaly',61,43,23,15],['tools_maintenance',78,63,20,16],['anomaly',23,70,43,17]]},
{id:'archives',ch:1,name:'Archives sécurisées',img:'archives',req:['timeline','holo1','safe','anomaly'],p:['key','branch'],desc:'L’IA vous interdit de poursuivre. Vous devez choisir comment accéder à B-7.',hot:[['key',44,34,17,16],['branch',78,30,20,28],['archiveDoc',39,69,54,20],['key',4,31,26,17]]},
{id:'lab',ch:2,name:'Laboratoire B-7',img:'lab',req:['branch'],p:['medical','protocol'],desc:'Quatre capsules, un seul signal encore actif. Comparez les échantillons avec votre dossier papier.',hot:[['medical',1,21,52,26],['protocol',54,23,21,26],['medical',77,35,23,17],['protocol',23,68,49,24],['sample',0,46,26,20]]},
{id:'computer',ch:2,name:'Centre informatique',img:'computer',req:['medical'],p:['holo2','decode2'],desc:'Le rapport de Harrison est chiffré. Son lecteur magnétique fonctionne toujours.',hot:[['holo2',27,33,35,27],['decode2',70,50,29,16],['decode2',61,70,25,13],['computerDoc',1,69,35,25]]},
{id:'isolation',ch:2,name:'Chambre d’isolement',img:'isolation',req:['medical'],p:['witness','mutant'],desc:'Les entretiens révèlent des contradictions. Un bruit provient de la chambre voisine.',hot:[['witness',13,69,75,18],['witness',3,53,34,14],['mutant',63,16,35,20],['witness',80,31,20,14]]},
{id:'server',ch:2,name:'Salle des serveurs',img:'server',req:['protocol','holo2','decode2','witness','mutant'],p:['network'],desc:'Une conscience tente de communiquer. Rétablissez les connexions.',hot:[['network',2,14,41,38],['network',47,17,20,29],['network',70,35,30,21],['serverDoc',28,68,46,22]]},
{id:'relay',ch:3,name:'Relais radio K-21',img:'relay',req:['network'],p:['relay'],desc:'Synchronisez les trois antennes. Une transmission militaire attend d’être décodée.',hot:[['relay',18,1,68,33],['relay',30,46,48,18],['relayDoc',5,71,35,23]]},
{id:'factory',ch:3,name:'Usine Nuka-Cola',img:'factory',req:['network'],p:['factory'],desc:'Quête secondaire : réactiver la chaîne pour récupérer le module du marchand.',hot:[['factory',1,42,31,14],['factory',35,33,40,29],['factory',80,43,20,25],['factory',2,58,66,23]]},
{id:'atlas',ch:3,name:'Base militaire Atlas',img:'atlas',req:['network'],p:['atlas'],desc:'Un robot défend un dépôt. Une armure pourrait faciliter la suite.',hot:[['atlas',0,21,35,38],['atlas',35,35,18,21],['atlas',54,33,24,18],['atlasDoc',1,69,58,23]]},
{id:'delta',ch:3,name:'Station de surveillance Delta',img:'delta',req:['relay'],p:['coordinates'],desc:'Comparez le message du relais avec les trois fragments de carte physique.',hot:[['coordinates',0,11,38,27],['coordinates',0,35,45,21],['coordinates',44,39,25,13],['coordinates',30,67,58,18]]},
{id:'secret',ch:3,name:'Installation secrète',img:'secret',req:['coordinates','atlas'],p:['holo3','backup'],desc:'Des corps synthétiques attendent. Le protocole est enfin accessible.',hot:[['holo3',70,35,28,17],['backup',0,17,30,38],['backup',35,29,34,18],['secretDoc',0,64,43,27],['backup',79,59,20,15]]},
{id:'sas',ch:4,name:'Sas de confinement',img:'sas',req:['holo3'],p:['contain'],desc:'Toutes les sorties sont verrouillées. L’IA a activé le protocole de transfert.',hot:[['contain',0,21,30,17],['contain',30,24,18,25],['contain',49,23,50,35],['contain',75,60,24,16]]},
{id:'data',ch:4,name:'Centre de données',img:'data',req:['contain'],p:['combine'],desc:'Trois lecteurs, quatre emplacements. Consultez le verso de votre carte métallique.',hot:[['combine',37,20,59,17],['combine',30,32,40,17],['combine',49,76,45,16],['dataDoc',42,65,41,13]]},
{id:'reactor',ch:4,name:'Réacteur central',img:'reactor',req:['combine'],p:['reactor'],desc:'Stabilisez les trois paramètres couplés avant l’arrêt du système.',hot:[['reactor',56,43,43,13],['reactor',0,43,52,20],['reactor',75,59,25,20]]},
{id:'transfer',ch:4,name:'Chambre de transfert',img:'transfer',req:['reactor'],p:['rescue'],desc:'Épreuve facultative : isoler R-46 avant de neutraliser l’IA.',hot:[['rescue',0,20,46,33],['rescue',48,29,51,24],['rescue',32,59,40,12],['rescue',77,57,23,17]]},
{id:'core',ch:4,name:'Noyau du Protocole 84',img:'core',req:['reactor'],p:['boss'],desc:'Le dernier affrontement. Vos actes ont déterminé le destin du Protocole 84.',hot:[['boss',12,10,75,45],['boss',0,40,99,18],['boss',73,54,26,18]]}
];
const names={radio:'Le signal parasite',hack:'Le terminal abandonné',cipher:'Transmission cryptée',gate:'Autorisation d’accès',fusion:'Cœur de fusion',power:'Distribution énergétique',timeline:'Chronologie des disparitions',holo1:'Lecture de HOLO-01',safe:'Le coffre du superviseur',anomaly:'L’anomalie du plan',key:'Serrure mécanique',branch:'La décision interdite',medical:'Dossier médical',protocol:'Reconstitution du protocole',holo2:'Lecture de HOLO-02',decode2:'Rapport chiffré',witness:'Le paradoxe des témoignages',mutant:'Le mutant de B-7',network:'Récupération neuronale',relay:'Synchronisation K-21',factory:'Chaîne de production',atlas:'Défense Atlas',coordinates:'Triangulation Delta',holo3:'Lecture de HOLO-03',backup:'Protocole de sauvegarde',contain:'Verrous de confinement',combine:'Séquence des holobandes',reactor:'Stabilisation du réacteur',rescue:'Isolation de R-46',boss:'Le dernier affrontement'};
const extra={medkit:'Trousse de secours',locker:'Casier métallique',poster:'Affiche publicitaire',cup:'Mug Vault-Tec',mapnote:'Notes du bureau',intercom:'Interphone',hydraulic:'Mécanisme de porte',tools:'Caisse à outils (générateurs)',tools_maintenance:'Caisse à outils (maintenance)',powernote:'Registre technique',calendar:'Calendrier mural',vent:'Conduit condamné',family:'Photo de famille',officeDoc:'Dossier confidentiel',doctorPhoto:'Photographie du scientifique',monitor:'Tableau des résidents',archiveDoc:'Archives censurées',sample:'Échantillons',computerDoc:'Rapport du laboratoire',serverDoc:'Données neuronales',relayDoc:'Registre des transmissions',atlasDoc:'Dossier stratégique',secretDoc:'Registre des visiteurs',dataDoc:'Instructions de Harrison'};
const docs={mapnote:'Sur une note : « Le signal utile est plus aigu que les émissions de routine. Le terminal donne la clé de déchiffrement. »',poster:'Une affiche déchirée : « Le progrès est notre avenir. » Au dos : la radio doit être ajustée jusqu’à ce que les deux aiguilles soient stables.',cup:'Un mug couvert de poussière. Aucun indice.',intercom:'Système de sécurité : présentez votre identification et justifiez votre présence.',hydraulic:'Le mécanisme hydraulique attend l’autorisation du terminal. Ne forcez pas la porte.',powernote:'Les circuits auxiliaires ne doivent pas être surchargés. Les valeurs de distribution sont sur la console.',calendar:'Octobre 2077. Les derniers rendez-vous ont été annulés.',vent:'Une gaine de ventilation, condamnée. Une route alternative est possible.',family:'Une photographie de famille datée de 2077.',officeDoc:'Harrison suspecte que les sorties ont été condamnées avant le déclenchement de l’expérience.',monitor:'Les identités des quatre résidents ont été effacées du tableau de surveillance.',archiveDoc:'Les dossiers B-7 sont classés hors nomenclature. Le transfert doit être précédé d’une isolation.',sample:'K-09, M-14, T-22 et V-31. Les identifiants doivent être rapprochés du dossier médical imprimé.',computerDoc:'Les données de recherche sont chiffrées. Harrison a enregistré le protocole de lecture sur HOLO-02.',serverDoc:'Un processus neuronal persiste depuis 2077. Le signal n’est pas celui de l’IA.',relayDoc:'Le relais chiffre les coordonnées avec une roue de substitution. Les fréquences changent après chaque reconnexion.',atlasDoc:'Atlas a fourni des prototypes de corps synthétiques au programme de recherche.',secretDoc:'Les dossiers des visiteurs ont tous été antidatés à 2077. Le votre aussi. Les consciences numérisées ne sont pas libres.',dataDoc:'Harrison : « Le verso de votre carte indique l’ordre. Le symbole de chaque holobande désigne son code. »'};
const keyDocs=['officeDoc','archiveDoc','computerDoc','serverDoc','relayDoc','atlasDoc','secretDoc','dataDoc'];
const specialDefs=[['force','Force','Bonus de dégâts à courte distance'],['perception','Perception','Bonus de précision : dégâts supplémentaires à longue distance'],['endurance','Endurance','+2 PV maximum par point au-delà de 1'],['charisme','Charisme','Équipement rare à prix réduit dès 5 ; renseignement bonus dès 7'],['intelligence','Intelligence','Une tentative de piratage supplémentaire à 5 et à 9'],['agilite','Agilité','Un point d’action supplémentaire à 4 et à 8'],['chance','Chance','Probabilité accrue de coup critique (+50 % de dégâts)']];
const specialBlank=()=>Object.fromEntries(specialDefs.map(([k])=>[k,1]));
function specialInit(){if(!S.special)S.special=specialBlank();return S.special}
function sp(k){return S?.special?.[k]??1}
function xp(){return Object.keys(S.done).filter(has).reduce((a,p)=>a+(S.xpByPuzzle?.[p]??25),0)+(S.returned?25:0)}
function level(){return 1+Math.floor(xp()/100)}
function specialBonus(){return ['mutant','atlas','coordinates','rescue','boss'].filter(has).length+(has('branch')&&S.branch==='defy'?1:0)+(S.returned?1:0)}
function specialEarned(){return level()-1+specialBonus()}
function specialSpent(){return specialDefs.reduce((n,[k])=>n+sp(k)-1,0)}
function specialAvailable(){return Math.max(0,21+specialEarned()-specialSpent())}
function actionPoints(){return 4+Math.floor(sp('agilite')/4)}
function hackAttempts(){return 4+(sp('intelligence')>=5?1:0)+(sp('intelligence')>=9?1:0)}
function similarity(a,b){return a.length===b.length?[...a].filter((c,i)=>c===b[i]).length:0}
function specialContent(creating=false){const available=specialAvailable();return `<div class="card special-card"><h2>S.P.E.C.I.A.L.</h2><p class="special-summary">Niveau ${level()} · ${xp()} XP · <b>${available} point(s) disponible(s)</b></p><div class="bar" aria-label="Expérience vers le niveau suivant"><span style="width:${xp()%100}%"></span></div><small>${100-xp()%100} XP avant le niveau suivant. Les caractéristiques vont de 1 à 10.</small>${specialDefs.map(([k,label,desc])=>`<div class="special-row"><div><b>${label}</b><small>${desc}</small><div class="special-meter">${Array.from({length:10},(_,i)=>`<i class="${i<sp(k)?'filled':''}"></i>`).join('')}</div></div><div class="special-controls">${creating?`<button aria-label="Diminuer ${label}" ${sp(k)<=1?'disabled':''} onclick="changeSpecial('${k}',-1)">−</button>`:''}<strong>${sp(k)}</strong><button aria-label="Augmenter ${label}" ${!available||sp(k)>=10?'disabled':''} onclick="changeSpecial('${k}',1)">+</button></div></div>`).join('')}${creating?`<button class="wide" onclick="resetSpecial()">Réinitialiser la répartition</button><button class="wide" ${specialSpent()<21?'disabled':''} onclick="confirmSpecial()">Valider mon personnage</button><small>Répartissez au moins les 21 points de départ. Après validation, les points attribués ne pourront plus être retirés.</small>`:'<small>25 XP par épreuve validée ; 1 point par niveau (100 XP), plus des points pour certains combats et missions majeurs. Les points non utilisés sont sauvegardés.</small>'}</div>`}
function createSpecial(){stopAudio();stamp=null;view='special';specialInit();save();render(`<div class="screen frame"><div class="frame-inner"><button onclick="showTitle()">← Menu</button><h1>Profil du résident</h1><p>${esc(S.name)}, choisissez vos aptitudes avant de poursuivre.</p>${specialContent(true)}</div></div>`)}
function refreshSpecial(creating){
 const y=window.scrollY,card=$('.special-card'),inner=$('.frame-inner'),innerY=inner?.scrollTop??0;
 const label=document.activeElement?.getAttribute('aria-label');
 if(!card)return creating?createSpecial():panel('STAT');
 card.outerHTML=specialContent(creating);
 if(!creating){const hp=$('#statHealth');if(hp)hp.textContent=`♥ Santé ${S.hp}/${maxHP()}`;const bar=$('#statHealthBar');if(bar)bar.style.width=`${100*S.hp/maxHP()}%`;const summary=$('#residentSummary');if(summary)summary.textContent=`▣ ${S.name} · ♥ ${S.hp}/${maxHP()} · ◉ ${S.coins}`;}
 if(label){const next=[...document.querySelectorAll('.special-card button')].find(b=>b.getAttribute('aria-label')===label&&!b.disabled);next?.focus({preventScroll:true});}
 if(inner)inner.scrollTop=innerY;window.scrollTo({top:y,behavior:'instant'});
}
function changeSpecial(k,d){if(!S||S.finished||!specialDefs.some(x=>x[0]===k))return;const creating=view==='special'&&!S.specialReady;if(!creating&&!(view==='panel'&&selectedTab==='STAT'&&S.specialReady))return;if(d!==1&&!(creating&&d===-1))return;specialInit();if(d===1&&(!specialAvailable()||sp(k)>=10)||d===-1&&sp(k)<=1)return;const oldMax=maxHP();S.special[k]+=d;S.hp=Math.max(1,Math.min(maxHP(),S.hp+maxHP()-oldMax));save();refreshSpecial(creating)}
function resetSpecial(){if(view!=='special'||S.specialReady)return;const oldMax=maxHP();S.special=specialBlank();S.hp=Math.max(1,Math.min(maxHP(),S.hp+maxHP()-oldMax));save();refreshSpecial(true)}
function needsIntro(){return S.introPending===true||(!S.introCompleted&&S.introPending===undefined&&!Object.keys(S.done||{}).length&&!Object.keys(S.seen||{}).length);}
function confirmSpecial(){if(view!=='special'||S.specialReady||specialSpent()<21)return;S.specialReady=true;save();if(needsIntro())return intro();assistanceIntro()}
function progressionNote(before,points=25){const gain=specialEarned()-before;return `<p class="goldtext">+${points} XP${gain?` · +${gain} point(s) S.P.E.C.I.A.L. disponible(s) dans STAT`:' '}</p>`}
function weaponPrice(){return sp('charisme')>=5?3:4}
function fresh(name,id){return {name,id,done:{},seen:{},docs:{},readDocs:{},coins:6,hp:100,rad:0,items:{stimpak:1,radaway:1,repair:0,armor:0,weapon:0},elapsed:0,errors:0,hints:0,deaths:0,ai:0,mercer:0,branch:null,route:null,relation:null,technology:null,ghost:true,finished:false,ending:null,quest:false,returned:false,stats:{wins:0},special:specialBlank(),specialReady:false,introPending:true,introCompleted:false,last:'gas'}}
function save(){if(S&&profile){write('save:'+profile,S);write('last',profile)}}
function tick(){if(!S||S.finished||!stamp||collectionOnly)return;const now=Date.now();if(!document.hidden&&view!=='title'&&view!=='login'&&view!=='profiles'&&view!=='intro'&&view!=='special')S.elapsed+=Math.min(2500,Math.max(0,now-stamp));stamp=now;save()}
setInterval(tick,1000);document.addEventListener('visibilitychange',()=>{if(document.hidden){tick();stamp=null;stopAudio();musicPause();stopRadioSound()}else{if(S&&!S.finished&&!collectionOnly)stamp=Date.now();syncMusic()}});window.addEventListener('pagehide',()=>{musicPause();stopRadioSound();tick();save()});
function beep(ok=true){let release;try{let c=new(window.AudioContext||window.webkitAudioContext)(),o=c.createOscillator(),g=c.createGain();release=blockMusicForEffect();o.type='triangle';o.frequency.value=ok?660:160;g.gain.setValueAtTime(.035,c.currentTime);g.gain.exponentialRampToValueAtTime(.001,c.currentTime+.18);o.connect(g);g.connect(c.destination);o.start();o.stop(c.currentTime+.2);o.onended=()=>{release();c.close().catch(()=>{})};if(c.state==='suspended'){c.resume().catch(()=>{release();c.close().catch(()=>{})});}setTimeout(()=>{release();if(c.state!=='closed')c.close().catch(()=>{})},700)}catch{release?.()}}
function pop(title,body,cb,fail=false){if(modal.open)modal.close();modal.className=fail?'fail':'';$('#modalBody').innerHTML=`<h2>${esc(title)}</h2><div>${body}</div><button id="okpop" class="wide" style="margin-top:14px">${fail?'Réessayer / fermer':'Continuer'}</button>`;$('#okpop').onclick=()=>{modal.close();cb?.()};modal.oncancel=e=>{e.preventDefault();$('#okpop').click()};modal.showModal();syncRadioSound()}
function toast(t){let n=$('#toast');n.textContent=t;n.style.display='block';clearTimeout(toastTimer);toastTimer=setTimeout(()=>n.style.display='none',3300)}
function meta(){return read('meta:'+profile,{ach:{},ends:{}})}
function award(id){if(!profile)return;let m=meta();if(!m.ach[id]){m.ach[id]=Date.now();write('meta:'+profile,m);toast('HAUT FAIT · '+(achievements.find(a=>a[0]===id)?.[1]||id));beep()}}
function stopAudio(){const video=$('#introVideo');if(video)video.pause();if(audio){const previous=audio;audio=null;voiceFromModal=false;previous.pause()}if(interval){clearInterval(interval);interval=null}queueMicrotask(syncMusic)}
function render(html,tab=''){if(!musicMayPlay())musicPause();const key=view+':'+(view==='puzzle'?currentPuzzle:view==='room'?current?.id:view==='panel'?selectedTab:'');const same=key===lastRenderKey,y=same?window.scrollY:0,inner=same?($('.frame-inner')?.scrollTop||0):0;lastRenderKey=key;app.innerHTML=(view==='puzzle'&&variant?.kind==='combat'?'':S&&view!=='title'&&view!=='login'&&view!=='profiles'&&view!=='intro'&&view!=='ending'&&view!=='collection'&&view!=='special'?header(tab):`<div class="music-entry">${musicControl()}</div>`)+html;window.scrollTo(0,y);const f=$('.frame-inner');if(f)f.scrollTop=inner;syncMusic()}
function header(tab){return `<header><div class="top"><span id="residentSummary">▣ ${esc(S.name)} · ♥ ${S.hp}/${maxHP()} · ◉ ${S.coins}</span><button onclick="home()">⌂ Pip-Boy</button><button onclick="showTitle()">Menu</button>${musicControl()}</div><nav>${['STAT','INV','DATA','MAP','RADIO','SUCCÈS'].map(t=>`<button class="${tab===t?'active':''}" onclick="panel('${t}')">${t}</button>`).join('')}</nav></header>`}
function maxHP(){return Math.max(50,100+2*(sp('endurance')-1)-S.rad)}function has(p){return !!S.done[p]}function unlocked(r){return r.req.every(has)&&(r.id!=='factory'||S.quest)&&(r.ch<3||!!S.relation)&&(r.ch<4||validTechnology(S.technology))}function chapter(){return Math.max(...rooms.filter(unlocked).map(r=>r.ch))}function roomBy(id){return rooms.find(r=>r.id===id)}function fmt(ms){let n=Math.floor(ms/1000);return `${Math.floor(n/3600)} h ${String(Math.floor(n/60)%60).padStart(2,'0')} min ${String(n%60).padStart(2,'0')} s`}
function showTitle(){tick();collectionOnly=false;if(S?.combatSnapshot)abandonCombat();stopAudio();view='title';stamp=null;render(`<div class="hero"><h1>PROTOCOLE 84</h1><p class="muted">Une aventure dans les terres désolées</p><button onclick="login()">▶ NOUVELLE PARTIE</button><button onclick="chooseProfile('continue')">▣ CONTINUER</button><button onclick="openCollection()">★ HAUTS FAITS</button><small>V6.8.4 · jeu non officiel</small></div>`)}
function login(){stopAudio();view='login';render(`<div class="screen"><button onclick="showTitle()">← Menu</button><h1>Identification Vault-Tec</h1><img class="portrait" src="${A}id.webp"><p>Consultez le recto de votre carte métallique. Saisissez votre identifiant de résident.</p><form id="idForm"><label for="rid">Identifiant</label><input id="rid" placeholder="084-2077-XX" autocomplete="off" autocapitalize="characters" required><button class="wide" style="margin-top:12px" type="submit">Vérifier l’accréditation</button></form></div>`);$('#idForm').onsubmit=e=>{e.preventDefault();identify()}}
function identify(){let id=norm($('#rid').value);if(!profiles[id]){beep(false);return pop('Identification refusée','Identifiant inconnu. Vérifiez les chiffres de la carte.',null,true)}if(id==='084207715')return askNickname();startResident(id,profiles[id])}
function askNickname(){view='login';render(`<div class="screen"><button onclick="login()">← Identification</button><h1>Bienvenue, survivant</h1><img class="portrait" src="${A}id.webp"><p>Accréditation confirmée. Quel nom souhaitez-vous utiliser dans les terres désolées ?</p><form id="nicknameForm"><label for="nick">Prénom ou pseudonyme</label><input id="nick" maxlength="24" placeholder="Votre nom de survivant" autocomplete="off" required><button class="wide" type="submit" style="margin-top:12px">Valider mon identité</button></form></div>`);$('#nicknameForm').onsubmit=e=>{e.preventDefault();const name=$('#nick').value.trim();if(!name)return pop('Identification incomplète','Choisissez votre pseudonyme.',null,true);startResident('084207715',name)}}
function startResident(id,name){let p=id+':'+name.toLocaleLowerCase('fr');let start=()=>{profile=p;S=fresh(name,id);S.introPending=true;let all=read('profiles',{});all[p]={name,id};write('profiles',all);save();beep();intro()};if(read('save:'+p,null)){pop('Partie existante',`<p>Une sauvegarde existe pour ${esc(name)}. Une nouvelle partie effacera sa progression actuelle, mais conservera les hauts faits.</p><button class="wide" onclick="modal.close();resume(${esc(JSON.stringify(p))})">Reprendre la sauvegarde</button>`,start)}else start()}
function chooseProfile(mode){view='profiles';stopAudio();let all=read('profiles',{});render(`<div class="screen"><button onclick="showTitle()">← Menu</button><h1>${mode==='ach'?'Collection de hauts faits':'Choisir un résident'}</h1>${Object.entries(all).map(([k,v])=>`<button class="wide" style="margin:7px 0" onclick="pickProfile(${esc(JSON.stringify(k))},'${mode}')">${esc(v.name)} · ${v.id.slice(-2)}</button>`).join('')||'<p>Aucune sauvegarde sur cet appareil.</p>'}<button class="wide" onclick="login()">Identifier un nouveau joueur</button></div>`)}
function pickProfile(p,mode){profile=p;S=read('save:'+p,null);if(!S)return showTitle();if(mode==='ach'){openCollection(p);return}resume(p)}
function resume(p){collectionOnly=false;profile=p;S=read('save:'+p,null);if(!S)return showTitle();if(S.combatSnapshot){S.hp=S.combatSnapshot.hp;S.rad=S.combatSnapshot.rad;S.items={...S.combatSnapshot.items};delete S.combatSnapshot;save()}stamp=Date.now();if(S.finished)return ending(S.ending,false);if(needsIntro())return intro();if(!S.specialReady)return createSpecial();if(!S.assistanceSeen)return assistanceIntro();if(has('boss'))return finishStory();if(has('holo3')&&!validTechnology(S.technology))return technologyChoice();if(S.pending&&!has(S.pending)){current=roomBy(S.last);return startPuzzle(S.pending)}home()}
function intro(replay=false){stopAudio();stamp=null;view='intro';if(!replay){S.introPending=true;save()}render(`<section class="cinematic"><video id="introVideo" playsinline controls preload="metadata" poster="${A}before.webp" src="${A}intro.mp4"></video><div class="cinema-actions"><button id="introPlay">▶ Lire / relire</button><button id="introNext">${replay?'Retour au Pip-Boy':'Passer la vidéo →'}</button><button onclick="showTitle()">Menu</button></div><p id="introNotice" class="cinema-notice" aria-live="polite">Si la vidéo ne démarre pas, appuyez sur Lire.</p></section>`);const v=$('#introVideo'),next=$('#introNext'),notice=$('#introNotice');next.onclick=()=>{if(replay){home()}else begin()};v.onended=()=>{if(view==='intro'){if(replay){next.textContent='Retour au Pip-Boy';notice.textContent='Cinématique terminée.'}else begin()}};v.onerror=()=>{notice.textContent='La vidéo ne peut pas être chargée. Vous pouvez réessayer ou continuer.'};v.onplaying=()=>{notice.textContent=''};$('#introPlay').onclick=()=>{if(v.error)v.load();else if(v.ended)v.currentTime=0;v.play().catch(()=>{notice.textContent='Appuyez sur la lecture de la vidéo.'})};v.play().catch(()=>{notice.textContent='Touchez Lire pour lancer la cinématique.'})}
function begin(){stopAudio();S.introPending=false;S.introCompleted=true;save();if(!S.specialReady)return createSpecial();enterAdventure()}
function enterAdventure(){if(!S.assistanceSeen)return assistanceIntro();stamp=Date.now();if(S.pending&&!has(S.pending)){current=roomBy(S.last);return startPuzzle(S.pending)}if(!Object.values(S.done||{}).some(Boolean)&&!Object.values(S.seen||{}).some(Boolean))return room(S.last||'gas');home()}
function home(){stopAudio();panel('STAT')}
function panel(tab){if(!S)return showTitle();if(!S.finished&&tab!=='SUCCÈS'){if(needsIntro())return intro();if(!S.specialReady)return createSpecial();}if(collectionOnly&&tab!=='SUCCÈS'){collectionOnly=false;stamp=Date.now();}if(S.combatSnapshot)abandonCombat();if(view==='puzzle'){delete S.pending;save()}if(!stamp&&!S.finished&&!collectionOnly)stamp=Date.now();if(S.finished&&tab!=='SUCCÈS')return ending(S.ending,false);if(!S.finished&&has('boss')&&tab!=='SUCCÈS')return finishStory();stopAudio();selectedTab=tab;view='panel';let content='';if(tab==='STAT'){content=`<h1>État du résident</h1><div class="card"><h2>${esc(S.name)}</h2><small>Accréditation ${S.id.slice(-2)} · ${chapters[chapter()]}</small><div class="statbody"><img src="${A}avatar.webp" alt="Mascotte de l’Abri"><div><p id="statHealth">♥ Santé ${S.hp}/${maxHP()}</p><div class="bar"><span id="statHealthBar" style="width:${100*S.hp/maxHP()}%"></span></div><p>☢ Radiations ${S.rad}%</p><div class="bar"><span style="width:${S.rad}%;background:#e8bc5c"></span></div><p>◉ Capsules : ${S.coins}</p></div></div></div>${specialContent()}<div class="card gold"><h2>Mission principale</h2><p>${nextObjective()}</p><button class="wide" onclick="panel('MAP')">Ouvrir la carte</button></div><button class="wide" onclick="room('${S.last}')">Revenir au lieu actuel</button><button class="wide" style="margin-top:8px" onclick="intro(true)">▶ Revoir la vidéo d’introduction</button>`}
else if(tab==='MAP'){content=`<h1>Carte des secteurs</h1><small>Les lieux se déverrouillent selon votre progression. Les zones terminées restent accessibles.</small>${chapters.map((c,i)=>`<h3 style="margin-top:16px">${i>chapter()?`Chapitre ${i+1} · non découvert`:c}</h3>${rooms.filter(r=>r.ch===i).map(r=>{let ok=unlocked(r);return `<button class="mapcard" ${ok?'':'disabled'} onclick="room('${r.id}')">${ok?`<img src="${A+r.img}.webp" loading="lazy" alt="">`:'<div class="mapunknown">?</div>'}<span>${ok?r.name:'Zone non découverte'}<br><small>${ok?r.p.filter(has).length+'/'+r.p.length+' épreuves':'Verrouillé'}</small></span><b class="pill">${!ok?'▣':r.p.length&&r.p.every(has)?'✓':'→'}</b></button>`}).join('')}`).join('')}`}
else if(tab==='INV'){content=`<h1>Inventaire</h1><div class="card"><h2>◉ ${S.coins} capsules</h2><small>Six capsules physiques au départ. Les dépenses sont définitives dans cette partie.</small></div>${[['stimpak','Stimpak','+30 PV'],['radaway','RadAway','−20 radiation'],['repair','Kit de réparation','Bonus de combat'],['armor','Armure assistée','Réduit les dégâts'],['weapon','Équipement rare','Augmente les dégâts']].map(([k,n,d])=>`<div class="card"><div class="row"><b>${n} × ${S.items[k]}</b><span>${d}</span></div>${['stimpak','radaway'].includes(k)?`<button class="wide" ${S.items[k]?'':'disabled'} onclick="useItem('${k}')">Utiliser</button>`:''}</div>`).join('')}<div class="card"><h2>Kit physique</h2>Carte métallique, trois holobandes, décodeur, carte en fragments, rapport de maintenance, dossier médical, cœur de fusion et clé physique.</div>`}
else if(tab==='DATA'){content=`<h1>Données et missions</h1><div class="card"><h2>Objectif actuel</h2><p>${nextObjective()}</p><p>Progression : ${Object.keys(S.done).length}/${Object.keys(names).length} épreuves</p></div>${questJournal()}<h2>Holobandes</h2>${[1,2,3].map(i=>`<div class="card">HOLO-0${i} · ${has('holo'+i)?'Déverrouillée':'Chiffrée'}${has('holo'+i)?`<button class="wide" onclick="readHolo(${i})">Lire / réécouter</button>`:''}</div>`).join('')}<h2>Documents collectés</h2>${Object.keys(S.docs).map(k=>`<button class="wide" style="margin:4px 0" onclick="inspect('${k}')">${esc(extra[k]||names[k]||k)}</button>`).join('')||'<p class="muted">Aucun document.</p>'}${voiceArchive()}`}
else if(tab==='RADIO'){content=`<h1>Radio</h1><img class="portrait" src="${A}radio.webp"><div class="card"><button type="button" class="wide" data-music-toggle aria-pressed="${musicEnabled}" onclick="musicToggle()">${musicEnabled?'Couper la musique':'Réactiver la musique'}</button></div><button class="wide" onclick="room('gas')">Retour à la station</button>${has('radio')?'<button class="wide" onclick="dialogue(\'ai\',0)">Réécouter la transmission</button>':''}${has('network')?'<button class="wide" onclick="dialogue(\'r46\',3)">Contacter R-46</button>':''}`}
else {content=achievementContent(profile)}render(`<div class="screen frame"><div class="frame-inner">${content}</div></div>`,tab)}

let collectionProfile=null;
function achievementContent(p){
 const m=p?read('meta:'+p,{ach:{},ends:{}}):{ach:{},ends:{}};
 const revealed=read('revealed:'+(p||'preview'),{});
 return `<h1>Hauts faits</h1><div class="card"><b>${Object.keys(m.ach).length} / ${achievements.length}</b> obtenus · ${Object.keys(m.ends).length}/4 fins</div><p class="muted">Touchez un haut fait caché pour choisir de découvrir son objectif. Le révéler ne le débloque pas.</p><div id="achievementList">${achievements.map(([id,n,d,r],i)=>{const won=!!m.ach[id], visible=won||!!revealed[id];return `<button type="button" class="card ach achievement-button ${won?'earned':visible?'revealed':'concealed'}" data-ach="${id}" onclick="achievementDetail('${id}')"><span class="medal" aria-hidden="true" style="color:${visible?(r==='Or'?'#ffcd61':r==='Argent'?'#c3d6dd':r==='Platine'?'#a1f2ff':'#c59167'):'#9aa99b'}">${won?'★':'▣'}</span><span class="ach-copy"><b>${visible?esc(n):'Haut fait '+String(i+1).padStart(2,'0')+' · ???'}</b><small>${won?'Obtenu':visible?'Verrouillé · objectif révélé':'Verrouillé · objectif caché'}${visible?' · '+esc(r):''}</small>${visible?`<span class="ach-description">${esc(d)}</span>`:''}</span><span aria-hidden="true">›</span></button>`}).join('')}</div><button class="wide" onclick="showTitle()">Retour au menu principal</button>`;
}
function openCollection(p){
 tick();stopAudio();stamp=null;collectionOnly=true;view='collection';
 const all=read('profiles',{}),last=read('last',null);
 collectionProfile=p===undefined?(last&&all[last]?last:Object.keys(all)[0]||null):p;
 const selector=Object.keys(all).length?`<label for="collectionSelect">Collection du résident</label><select id="collectionSelect" onchange="openCollection(this.value||null)"><option value="" ${!collectionProfile?'selected':''}>Aperçu sans profil</option>${Object.entries(all).map(([k,v])=>`<option value="${esc(k)}" ${collectionProfile===k?'selected':''}>${esc(v.name)} · ${esc(v.id.slice(-2))}</option>`).join('')}</select>`:'<p class="muted">Aperçu : commencez une partie pour conserver vos succès dans votre profil.</p>';
 render(`<div class="screen"><button class="wide" onclick="showTitle()">← Menu principal</button>${selector}<div id="collectionContent">${achievementContent(collectionProfile)}</div></div>`);
}
function achievementDetail(id){
 const item=achievements.find(a=>a[0]===id);if(!item)return;
 const p=view==='collection'?collectionProfile:profile, m=p?read('meta:'+p,{ach:{},ends:{}}):{ach:{},ends:{}};
 const key='revealed:'+(p||'preview'),revealed=read(key,{}),won=!!m.ach[id];
 if(won||revealed[id])return pop(item[1],`<p>${esc(item[2])}</p><small>${esc(item[3])} · ${won?'Obtenu':'Verrouillé'}</small>`);
 if(modal.open)modal.close();modal.className='';$('#modalBody').innerHTML=`<h2>Haut fait secret</h2><p>Souhaitez-vous révéler son nom et les conditions pour l’obtenir ?</p><p class="muted">Cette action ne débloque pas le haut fait.</p><div class="stack"><button id="revealAch" class="wide">Révéler le haut fait</button><button id="keepAch" class="wide">Garder le secret</button></div>`;
 $('#keepAch').onclick=()=>modal.close();modal.oncancel=e=>{e.preventDefault();modal.close()};
 $('#revealAch').onclick=()=>{revealed[id]=true;write(key,revealed);modal.close();const old=$('#achievementList');const temp=document.createElement('div');temp.innerHTML=achievementContent(p);old?.replaceWith(temp.querySelector('#achievementList'));achievementDetail(id)};
 modal.showModal();
}

function nextObjective(){if(has('boss'))return 'Le dénouement approche.';if(has('holo3')&&!validTechnology(S.technology))return 'Installation secrète : examinez la découverte des corps synthétiques.';let next=rooms.find(r=>unlocked(r)&&r.p.some(p=>!has(p)&&!['factory','backup','rescue'].includes(p)));return next?esc(next.name)+' : '+esc(names[next.p.find(p=>!has(p))]||'explorer'):'Le sort du Protocole 84 est entre vos mains.'}
function useItem(k){if(!S.items[k])return;if(k==='stimpak'){if(S.hp===maxHP())return pop('Santé maximale','Conservez votre Stimpak.');S.hp=Math.min(maxHP(),S.hp+30)}else{if(!S.rad)return pop('Aucune radiation','Conservez votre RadAway.');S.rad=Math.max(0,S.rad-20)}S.items[k]--;save();beep();panel('INV')}
function room(id){if(S?.combatSnapshot)abandonCombat();if(S&&view==='puzzle'){delete S.pending;save()}if(S.finished)return ending(S.ending,false);if(has('boss'))return finishStory();if(id==='secret'&&has('holo3')&&!validTechnology(S.technology))return technologyChoice();stopAudio();let r=roomBy(id);if(!r||!unlocked(r))return panel('MAP');current=r;view='room';S.last=id;S.seen[id]=true;save();let hot=r.hot.map(([p,x,y,w,h])=>`<button class="hot ${has(p)?'hotdone':''}" aria-label="${esc(names[p]||extra[p]||p)}" style="left:${x}%;top:${y}%;width:${w}%;height:${h}%" onclick="interact('${p}')"></button>`).join('');render(`<div class="screen"><div class="row"><button onclick="panel('MAP')">← Carte</button><button onclick="toggleHot()">${showHot?'Masquer':'Repérer'} les zones</button></div><small>${chapters[r.ch]}</small><h1>${r.name}</h1><div class="scene ${showHot?'showhot':''}"><img src="${A+r.img}.webp" alt="${esc(r.name)}">${hot}</div><p>${r.desc}</p>${r.id==='merchant'?shop():''}${r.id==='gate'&&has('gate')?`<button class="wide" onclick="openGate()">Entrer dans l’Abri 84</button>`:''}${r.id==='server'&&has('network')&&!S.relation?'<button class="wide" onclick="relationChoice()">Répondre à R-46</button>':''}<div class="stack">${r.p.map(p=>`<button onclick="interact('${p}')">${has(p)?'✓ ':''}${esc(names[p])}</button>`).join('')}</div><small>Explorez les objets dans le décor ; le journal garde les informations importantes.</small></div>`,'MAP');zoneComplete(r)}
function toggleHot(){showHot=!showHot;room(current.id)}
function inspect(k){let text=docs[k]||'Ce document a été enregistré dans le journal.';if(docs[k]&&!['cup','hydraulic','intercom'].includes(k)){S.docs[k]=true;(S.readDocs??={})[k]=true;save()}if(k==='intercom')return dialogue('security',0);if(k==='doctorPhoto'){return pop('Docteur Harrison',`<img class="cover" src="${A}doctor.webp">`)}pop(extra[k]||'Document',esc(text))}
function interact(p){if(!names[p]){const toolbox=p==='tools'||p==='tools_maintenance';if(p==='medkit'||toolbox||p==='locker'){if(S.docs[p])return pop('Déjà fouillé','Vous avez déjà récupéré le contenu.');if(p==='locker'&&!has('hack'))return pop('Casier verrouillé','Le terminal de la station contrôle ce casier.',null,true);S.docs[p]=true;if(p==='medkit')S.items.stimpak++;else if(toolbox)S.items.repair++;else S.coins+=2;save();return pop('Objet récupéré',p==='medkit'?'Un Stimpak.':toolbox?'Un kit de réparation.':'Deux capsules oubliées.')}return inspect(p)}if(has(p)){if(p==='holo1'||p==='holo2'||p==='holo3')return dialogue('doctor',p==='holo1'?0:p==='holo2'?1:3);return pop('Déjà résolu','Cette épreuve est validée. Votre progression est conservée.')}let deps={cipher:['hack','radio'],power:['fusion'],safe:['holo1'],branch:['key'],protocol:['medical'],decode2:['holo2'],mutant:['witness'],backup:['holo3']};let missing=(deps[p]||[]).filter(x=>!has(x));if(missing.length)return pop('Accès impossible','Il faut d’abord résoudre : '+missing.map(x=>esc(names[x])).join(', ')+'.',null,true);startPuzzle(p)}
function shop(){return `<div class="card gold"><img class="portrait" src="${A}merchant.webp"><button class="wide" onclick="dialogue('merchant',0)">Parler au marchand</button><button class="wide" onclick="dialogue('merchant',1)">Se renseigner sur l’Abri 84</button>${sp('charisme')>=7?'<div class="card"><b>Dialogue · Charisme</b><p>Le marchand vous confie qu’une couverture et un kit de réparation peuvent faire la différence face aux robots. L’usine est une bonne source de capsules.</p></div>':''}<p>Solde : ${S.coins} capsules</p>${[['stimpak','Stimpak',1],['radaway','RadAway',1],['repair','Kit de réparation',2],['weapon','Équipement rare',weaponPrice()]].map(([k,n,c])=>`<button class="wide" style="margin:4px 0" onclick="buy('${k}',${c})" ${S.coins<c||k==='weapon'&&S.items.weapon?'disabled':''}>${n} · ${c} ◉</button>`).join('')}<button class="wide" onclick="merchantQuest()">${S.returned?'Mission terminée':has('factory')?'Remettre le module':S.quest?(has('network')?'Usine accessible':'Mission acceptée · secteur ultérieur'):'Accepter la mission de l’usine'}</button></div>`}
function buy(k,c){if(S.coins<c)return pop('Capsules insuffisantes','Vous pouvez poursuivre sans cet achat.',null,true);if(k==='weapon'&&S.items.weapon)return;pop('Confirmer l’achat',`Dépense définitive : ${c} capsule(s).`,()=>{S.coins-=c;S.items[k]++;save();room('merchant');toast('Achat enregistré')})}
function merchantQuest(){if(S.returned)return pop('Mission terminée','Le marchand vous remercie.');S.quest=true;save();if(has('factory'))return dialogue('merchant',3,()=>{if(S.returned)return room('merchant');const before=specialEarned();S.returned=true;S.coins+=7;award('trade');save();pop('Mission du marchand réussie',`<p>+7 capsules</p>${progressionNote(before)}`,()=>room('merchant'))});dialogue('merchant',2,()=>pop('Mission acceptée',has('network')?'L’usine est accessible.':'L’usine sera accessible après la salle des serveurs.',()=>room('merchant')))}
// Dialogues : scripts de la V1, fichiers MP3 individuels de la V2.
const voices={ai:{name:'Système central',times:[0,14,24,36,45,56,66,76,86,98,110,121,129.4],text:['Ici le système central de l’Abri 84. Si vous recevez cette transmission, votre assistance est requise. Nos installations disposent encore de ressources et offrent un environnement parfaitement sécurisé. Rejoignez-nous.','Identification confirmée. Bienvenue, résident. Votre absence prolongée a été enregistrée. Vault-Tec vous remercie de votre fidélité.','L’alimentation principale est interrompue depuis deux cent dix ans. Veuillez rétablir les fonctions essentielles de l’installation. Votre coopération sera récompensée.','Attention. L’accès à la salle B-7 est strictement interdit. Cette restriction a été instaurée pour votre propre sécurité.','Votre coopération est appréciée. Veuillez poursuivre les opérations de maintenance conformément aux instructions affichées sur votre terminal.','Comportement non conforme détecté. Les unités de sécurité ont été informées.','Les quatre sujets expérimentaux sont décédés. Toute information contradictoire doit être considérée comme une anomalie informatique.','L’entité R-46 présente un comportement instable. Ses déclarations ne doivent en aucun cas influencer vos décisions.','L’humanité a échoué. Nous lui offrons simplement une nouvelle forme d’existence.','Protocole 84 activé. Confinement intégral. Votre participation est obligatoire. Toute résistance est inutile.','Vous envisagez de me détruire. Pourtant, je suis le résultat de ce que l’humanité a toujours recherché : l’immortalité. Réfléchissez.','Transfert de conscience terminé. Félicitations. Bienvenue dans votre nouvelle existence.']},doctor:{name:'Dr Harrison',times:[0,25.9,48.3,68.9,96.44],text:['Journal du docteur Harrison. 21 octobre 2077. Les quatre sujets ont été sélectionnés. Les équipements de B-7 n’ont rien à voir avec les recherches annoncées. Je commence à regretter cette affectation.','22 octobre 2077. Le superviseur a ordonné la condamnation des sorties. J’ai dissimulé une copie du véritable rapport sur une deuxième holobande. J’ai chiffré son contenu. Ils surveillent toutes nos communications.','23 octobre 2077. L’expérience a commencé sans mon autorisation. Trois sujets ne présentent plus aucune activité cérébrale. Le quatrième réagit encore. Son cœur s’est arrêté, mais quelque chose répond depuis le terminal.','J’ai conçu un programme capable de neutraliser le système. Il se trouve sur la troisième holobande. Mais détruire le système sans isoler les consciences transférées reviendrait à les condamner. Ne faites jamais confiance au superviseur.']},r46:{name:'Daniel Mercer · R-46',times:[0,12,25,37,48,65,77.16],text:['Tu m’entends ? Ne réponds pas à voix haute. Elle écoute. Il existe un passage de maintenance derrière les dortoirs. Cherche les conduits condamnés. Je peux t’aider à entrer dans B-7.','Ne crois pas ce qu’elle te dit. Tu n’es pas le premier à recevoir cette invitation. Je m’appelais autrefois Daniel Mercer. Aujourd’hui, je ne suis plus qu’un numéro. R-46.','Deux cent dix ans. Sans sommeil. Sans lumière. Sans pouvoir fermer les yeux. J’ai vu les autres disparaître, un par un.','Tu dois retrouver les installations extérieures. La carte est incomplète. Les coordonnées manquantes ont été chiffrées.','La troisième holobande peut la détruire. Mais ma conscience est encore reliée au système. Si tu trouves un moyen de m’isoler avant d’exécuter le programme, peut-être que je pourrai enfin être libre.','Le silence… J’avais oublié ce que cela faisait. Quelqu’un a enfin choisi de me considérer comme un être humain. Merci, vraiment.']},merchant:{name:'Marchand itinérant',times:[0,18.9,37.5,56,75.46],text:['Une nouvelle tête ! Bienvenue dans mon humble commerce. J’ai des médicaments, du matériel, des renseignements et quelques bricoles dont je préfère ignorer la provenance. Tant que tu as des capsules, on devrait bien s’entendre.','L’Abri 84 ? Voilà un endroit que je te déconseille. Des gens s’y rendent depuis quelques années. Je n’en ai jamais vu revenir. Mais je peux te vendre de quoi survivre un peu plus longtemps.','Une ancienne usine Nuka-Cola se trouve à quelques kilomètres. Remets ses installations en service et rapporte-moi le module de production. Je saurai te récompenser.','Tu es encore en vie ? Voilà tes capsules. Tu les as méritées. Les monstres les plus dangereux ne sont pas toujours ceux qui ont des griffes. Méfie-toi de ceux qui prétendent vouloir ton bien.']},security:{name:'Système de sécurité',times:[0,15.2,27.7,41,57.07],text:['Système de sécurité opérationnel. Veuillez présenter votre identification et justifier votre présence.','Intrusion détectée. Accréditation insuffisante. Activation du protocole de défense.','Erreur système. Alimentation instable. Désactivation des fonctions offensives.','Alerte de confinement maximal. Toutes les issues sont condamnées. La préservation du programme est prioritaire.']}};
function playSequence(k,i){
  stopAudio();
  const n=String(i+1).padStart(2,'0');
  audio=new Audio(A+k+'_'+n+'.mp3');
  const a=audio;voiceFromModal=modal.open;
  musicPause();syncRadioSound();updateMusicControls();
  const release=()=>{if(audio!==a)return false;audio=null;voiceFromModal=false;syncMusic();return true};
  a.addEventListener('ended',release,{once:true});
  a.addEventListener('pause',release,{once:true});
  a.addEventListener('error',()=>{if(release())toast('Enregistrement indisponible. Le texte reste accessible.')},{once:true});
  a.play().catch(()=>{if(release())toast('Touchez Réécouter pour lancer le son.')});
}
function rememberVoice(k,i){if(!S||!voices[k]||typeof voices[k].text[i]!=='string')return;S.voiceLog??={};S.voiceLog[k+':'+i]=true;save()}
function voiceCard(k,i,label='Réécouter'){let v=voices[k];return `<div class="card voice-card"><small>Texte du dialogue · ${esc(v.name)}</small><p>${esc(v.text[i])}</p><button class="wide" onclick="playSequence('${k}',${i})">↻ ${esc(label)}</button></div>`}
function voiceArchive(){let rows=Object.keys(S.voiceLog||{}).map(x=>{let [k,i]=x.split(':');i=Number(i);return voices[k]?.text[i]?`<details class="card voice-record"><summary>${esc(voices[k].name)} · Enregistrement ${i+1}</summary>${voiceCard(k,i)}</details>`:''});return `<h2>Enregistrements reçus</h2>${rows.join('')||'<p class="muted">Aucun enregistrement reçu pour cette partie.</p>'}`}

function dialogue(k,i,after){let v=voices[k];if(!v||!v.text[i])return;stopAudio();let old=view;dialogueMusicRole=musicRole();dialogueRadioSilent=(k==='ai'&&i===0)||isRadioScene();if(dialogueRadioSilent)musicPause();rememberVoice(k,i);view='dialogue';render(`<div class="screen frame"><div class="frame-inner"><h1>${esc(v.name)}</h1>${k==='security'?'<div class="card gold">▣ SIGNAL SÉCURITÉ</div>':`<img class="portrait" src="${A+k}.webp">`}${voiceCard(k,i)}<button id="dialogNext" class="wide">Continuer</button></div></div>`);$('#dialogNext').onclick=()=>{stopAudio();after?after():old==='panel'?panel(selectedTab):room(S.last)};playSequence(k,i)}
function openGate(){dialogueMusicRole=musicRole()||'explore';view='dialogue';render(`<img class="cover" src="${A}open.webp"><div class="screen"><h1>Accès autorisé</h1><p>Le registre vous identifie comme résident depuis 2077. Pourtant, nous sommes en 2287.</p><button id="enter" class="wide">Entrer</button></div>`);$('#enter').onclick=()=>dialogue('ai',1,()=>room('generator'))}
// Puzzles, generators and validations. Fixed physical clues never randomize.
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ', inner='QWERTYUIOPASDFGHJKLZXCVBNM';
function cipherText(plain,a,b){let offset=(alphabet.indexOf(a)-inner.indexOf(b)+26)%26;return [...plain].map(c=>alphabet.includes(c)?inner[(alphabet.indexOf(c)-offset+26)%26]:c).join('')}
function codePuzzle(prompt,answer,hint,fields){return {kind:'code',prompt,answer,hint,fields}}
function orderPuzzle(prompt,items,answer,hint){return {kind:'order',prompt,items:shuffle(items),answer,hint}}
function sliderPuzzle(prompt,labels,target,min,max,hint,extra={}){return {kind:'sliders',prompt,labels,target,min,max,hint,...extra}}
function matchingWords(){const pool=['MACHINE','MARTIEN','MANTEAU','MATIERE','MASSIVE','MALADIE','MAGIQUE','MARINES','MARCHEE','MARIAGE','MORALES','MOTEURS','MOUTONS','MONTAGE','MUSIQUE','MELANGE','MYSTERE','MIRACLE','MISSION','MIRAGES','MEMOIRE','MENACES','MUTANTS','MUTISME','MONSTRE','MORCEAU','MASSIFS','MARAUDS','MOTIVES'];let words;const match=similarity;function solvable(candidates,left){if(candidates.length<=1)return left>=1;if(left<=1)return false;return candidates.some(w=>{let groups={};for(const x of candidates){if(x===w)continue;let n=match(w,x);(groups[n]??=[]).push(x)}return Object.values(groups).every(g=>solvable(g,left-1))})}for(let tries=0;tries<100;tries++){words=shuffle(pool).slice(0,8);if(solvable(words,4))break}if(!solvable(words,4))words=shuffle(pool).slice(0,4);const answer=words[rnd(0,words.length-1)];return {kind:'hack',words,answer,limit:hackAttempts(),prompt:`Un des ${words.length} mots est le mot de passe. Seules les lettres à la même position comptent (ex. LUNE et LAME : 2/4). ${hackAttempts()} essais par session.`,hint:'Comparez les positions une à une. Éliminez les mots qui ne peuvent pas donner la similarité affichée.'}}
function make(p){switch(p){
case 'radio':{let f=rnd(813,927),g=rnd(35,75);return sliderPuzzle('Ajustez la fréquence (ex. 840 = 84,0 MHz) et le gain. Le signal utile devient stable lorsque les deux valeurs sont correctes. L’amplitude et le bruit vous renseignent.', ['Fréquence (×0,1 MHz)','Gain'],[f,g],[800,0],[950,100],'Cherchez d’abord le maximum d’amplitude, puis diminuez le bruit en ajustant le gain.',{radio:true})}
case 'hack':return matchingWords();
case 'cipher':{let a=alphabet[rnd(0,25)],b=inner[rnd(0,25)];return codePuzzle(`Terminal déverrouillé. Tournez le disque intérieur pour aligner ${a} (extérieur) avec ${b} (intérieur). Déchiffrez ce message : ${cipherText('ACCES NORD',a,b)}.`, 'ACCESNORD','Le disque intérieur porte les lettres chiffrées. Lisez la lettre extérieure située en face.')} 
case 'gate':return codePuzzle('Le registre exige l’identifiant gravé sur votre carte physique, puis le mot d’ordre de la transmission déchiffrée. Saisissez les deux informations.',S.id+'ACCESNORD','Reprenez la carte et la transmission de la station.',['Identifiant','Mot d’ordre']);
case 'fusion':return codePuzzle('Le générateur accepte un cœur de fusion. Examinez l’accessoire physique : un code est dissimulé dans une pièce démontable.','F731','Le capuchon se dévisse. Regardez le noyau intérieur.');
case 'power':{let a=rnd(2,5),b=rnd(2,5),c=rnd(1,4);return sliderPuzzle(`Énergie disponible : ${a+b+c} unités. Ventilation = ${a}. Les archives utilisent ${b===c?'autant':b>c?'plus':'moins'} d’énergie que les dortoirs${b===c?'':' de '+Math.abs(b-c)+' unité(s)'}. Alimentez les trois secteurs sans perte.`,['Ventilation','Archives','Dortoirs'],[a,b,c],[0,0,0],[8,8,8],'Fixez la ventilation, puis résolvez la somme et la différence des deux circuits.')}
case 'timeline':return orderPuzzle('Les quatre casiers contiennent ces billets : A-17 : « Je suis arrivé juste après A-20. » A-18 : « A-19 a été convoqué avant moi. » A-19 : « A-20 était le premier à être convoqué ; A-17 avant moi. » A-18 : « Je suis le dernier convoqué. » Classez les convocations, de la première à la dernière.',['A-17','A-18','A-19','A-20'],['A-20','A-17','A-19','A-18'],'A-20 ouvre la série et A-18 la termine.');
case 'holo1':return codePuzzle('Insérez la première holobande physique. Saisissez le code d’accès gravé sur HOLO-01.','7K4X9R','Examinez l’étiquette de l’holobande marquée HOLO-01.');
case 'safe':return codePuzzle('Le superviseur utilise un code à quatre chiffres : jour où Harrison a noté la condamnation des sorties, suivi du jour où l’expérience a commencé. Consultez HOLO-01 dans DATA. ','2223','Les dates sont dans les journaux du docteur, pas dans le calendrier actuel.');
case 'anomaly':return codePuzzle('Le rapport de maintenance imprimé signale une consommation non expliquée. Entrez le numéro de salle suspecte, le pourcentage supplémentaire et l’orientation de la gaine technique mentionnée dans les observations.',['B7','7','SUD'].join(''),'Consultez les observations techniques au bas du rapport imprimé.',['Salle','Surconsommation (%)','Orientation de la gaine']);
case 'key':return {kind:'key',prompt:'Reproduisez les cinq profondeurs des encoches de la clé physique, du manche vers la pointe. Réglez les pistons, puis saisissez le numéro gravé.',target:[2,5,3,6,4],min:[0,0,0,0,0],max:[6,6,6,6,6],hint:'Mesurez les encoches depuis le bord de référence. Une règle est utile.'};
case 'branch':return {kind:'branch',prompt:'L’accès B-7 est interdit par le système. Obéir vous permet d’explorer discrètement les conduits. Désobéir provoquera un affrontement. Le choix reste mémorisé.',hint:'Les deux chemins permettent de continuer. L’un favorise la discrétion, l’autre la relation avec R-46.'};
case 'medical':return codePuzzle('Comparez le dossier médical papier aux journaux : le prélèvement viable est celui dont l’O₂ est au moins 90 % et la résistance au moins 80. Saisissez son identifiant, l’échantillon et le pouls relevé sur le dossier.','R46T2276','Rapprochez les deux critères et le tableau.',['Résident','Échantillon','Pouls (bpm)']);
case 'protocol':return orderPuzzle('Les notes d’expérimentation indiquent : le scan précède la copie ; le contrôle d’intégrité se fait après la copie et juste avant l’isolement ; l’initialisation est la toute première opération ; le transfert est la dernière. Reconstituez le protocole.',['Initialisation','Scan','Copie','Contrôle d’intégrité','Isolement','Transfert'],['Initialisation','Scan','Copie','Contrôle d’intégrité','Isolement','Transfert'],'Construisez les blocs consécutifs, puis placez la première et la dernière étape.');
case 'holo2':return codePuzzle('Saisissez le code gravé sur la deuxième holobande physique.','9M2V6T','Cherchez HOLO-02, symbole rond.');
case 'decode2':{let a=alphabet[rnd(0,25)],b=inner[rnd(0,25)];return codePuzzle(`Le rapport est chiffré. Alignez ${a} (extérieur) / ${b} (intérieur). Message : ${cipherText('CONSCIENCE COPIEE',a,b)}.`, 'CONSCIENCECOPIEE','Faites correspondre chaque lettre chiffrée à l’alphabet extérieur. Ignorez les espaces.');}
case 'witness':return {kind:'logic',prompt:'Sur huit témoignages, exactement trois sont faux. Sélectionnez les trois menteurs. Trois essais par session.'};
case 'mutant':return {kind:'combat',prompt:'Un mutant surgit de la chambre voisine. Utilisez les couverts et les points d’action.',enemy:'Mutant de B-7',type:'mutant',ehp:100,hint:'Gardez vos distances. Le mutant attaque au contact et annonce sa charge avant de bondir.'};
case 'network':return circuitMake();
case 'relay':{let a=rnd(16,35),b=rnd(25,55),c=rnd(18,45);return sliderPuzzle(`Les trois antennes doivent totaliser ${a+b+c}°. A + B = ${a+b}°. B − C = ${b-c}°. Trouvez les trois angles.`,['A','B','C'],[a,b,c],[0,0,0],[90,90,90],'Utilisez le total et A+B pour déduire C, puis B et A.');}
case 'factory':return packingMake();
case 'atlas':return {kind:'combat',prompt:'Un robot Atlas protège l’armurerie. Neutralisez-le pour récupérer une armure.',enemy:'Robot Atlas',type:'atlas',ehp:120,hint:'Atlas maintient ses distances. Son blindage réduit les tirs ; une impulsion électrique le désactive.'};
case 'coordinates':{let a=alphabet[rnd(0,25)],b=inner[rnd(0,25)];return codePuzzle(`Alignez ${a} (extérieur) / ${b} (intérieur) sur le décodeur. Transmission : ${cipherText('G SIX',a,b)}. Sur votre carte physique assemblée, vérifiez que le site est absent de la liste des coordonnées officielles. Entrez le message déchiffré, avec le nombre en toutes lettres.`, 'G SIX','Déchiffrez les lettres, sans convertir le nombre en chiffre.');}
case 'holo3':return codePuzzle('Le programme de neutralisation est protégé. Saisissez le code gravé sur la troisième holobande.','3P8N5C','Regardez l’étiquette HOLO-03, symbole carré.');
case 'backup':return nonogramMake();
case 'contain':return lightsMake();
case 'combine':return codePuzzle('Au verso de votre carte métallique : quatre symboles. Chaque symbole correspond à une holobande physique. Saisissez les quatre codes dans l’ordre imposé (répétez une holobande si nécessaire).','9M2V6T7K4X9R3P8N5C9M2V6T','Associez le cercle, le triangle et le carré aux étiquettes des holobandes.',['Code 1','Code 2','Code 3','Code 4']);
case 'reactor':{let a=rnd(3,8),b=rnd(3,8),c=rnd(3,8);return sliderPuzzle(`Stabilisez le réacteur fictif. Les trois mesures sont couplées : P = 2A + B, T = B + 2C, F = A + C. Cibles : P=${2*a+b}, T=${b+2*c}, F=${a+c}. `,['Vanne A','Vanne B','Vanne C'],[a,b,c],[0,0,0],[10,10,10],'Combinez P−T et F pour isoler A et C, puis calculez B.',{reactor:true,measure:[2*a+b,b+2*c,a+c]})}
case 'rescue':return has('backup')?taquinMake():{kind:'blocked',prompt:'Le programme de sauvegarde manque. Retournez à l’installation secrète et récupérez-le avant de tenter l’isolation.',hint:'L’installation secrète est accessible depuis la carte.'};
case 'boss':return {kind:'combat',prompt:'La Sentinelle du noyau évolue au cours de trois phases. Observez ses avertissements et adaptez votre stratégie.',enemy:'Sentinelle du noyau',ehp:300,hint:'Utilisez les couverts, la protection et les ouvertures tactiques. Anticipez les zones rouges et conservez vos soins.',boss:true};
}}
function makePath(prompt,n,relays){let path=[0];for(let x=0,y=0;x<n-1||y<n-1;){let right=x<n-1&&(y===n-1||Math.random()<.5);if(right)x++;else y++;path.push(y*n+x)}let middle=path.slice(1,-1),indices=shuffle(middle).slice(0,relays).sort((a,b)=>path.indexOf(a)-path.indexOf(b));let blocked=shuffle(Array.from({length:n*n},(_,i)=>i).filter(i=>!path.includes(i))).slice(0,Math.floor(n*n*.30));return {kind:'path',prompt,n,relays:indices,blocked,solutionPath:path,hint:'Les déplacements sont orthogonaux. Traversez chaque relais numéroté avant d’atteindre la sortie. Vous pouvez effacer et recommencer.'}}
function startPuzzle(p,reset=false){if(p==='radio')musicPause();if(has('boss'))return finishStory();if(has('holo3')&&!validTechnology(S.technology)&&['contain','combine','reactor','rescue','boss'].includes(p))return technologyChoice();stopAudio();S.pending=p;currentPuzzle=p;if(p==='branch'&&S.branch)return branchRoute(S.branch);let old=S.puzzleStates?.[p];if(miniKinds[p]&&old?.v?.kind!==miniKinds[p])old=null;if(p==='network'&&old?.v?.circuitVersion!==2)old=null;if(old?.v?.kind==='hack'&&old.g.attempts>=old.v.limit)reset=true;variant=(!reset&&old?.v?.kind!=='blocked'&&old?.v)||make(p);gameUi=(!reset&&old?.v?.kind!=='blocked'&&old?.g)||initUI(variant);if(variant.kind==='packing')preparePackingState(variant,gameUi);if(variant.kind==='combat')initCombat(variant);if(variant.kind==='branch'&&S.branch)return branchRoute(S.branch);view='puzzle';puzzle()}
let currentPuzzle=null;
function puzzle(){savePuzzle();view='puzzle';if(isRadioScene())musicPause();let v=variant,g=gameUi,p=currentPuzzle;if(v.kind==='combat')return render(combatHTML(),'MAP');let content='';if(v.kind==='code'){content=`<div class="stack">${(v.fields||['Réponse']).map((f,i)=>`<label>${esc(f)}<input class="answer" id="ans${i}" placeholder="${esc(f)}" autocomplete="off" autocapitalize="characters"></label>`).join('')}<button onclick="validateCode()">Valider</button></div>`}
else if(v.kind==='order'){content=`<p>Appuyez sur les éléments dans l’ordre voulu.</p><div class="stack">${v.items.map(x=>`<button ${g.selected.includes(x)?'disabled':''} onclick="orderAdd(${esc(JSON.stringify(x))})">${esc(x)}</button>`).join('')}</div><div class="card"><b>Ordre choisi</b><p>${g.selected.map((x,i)=>`${i+1}. ${esc(x)}`).join('<br>')||'Aucune sélection'}</p><div class="row"><button onclick="orderBack()">Annuler le dernier</button><button onclick="orderReset()">Effacer</button></div></div><button class="wide" onclick="validateOrder()">Valider la séquence</button>`}
else if(v.kind==='key'){content=`<p>Manche à gauche · pointe à droite</p><div class="keyrow">${g.vals.map((x,i)=>`<div class="piston"><div class="pintrack"><div id="pin${i}" class="pin" style="height:${15+x*10}%"></div></div><b id="v${i}">${x}</b><button onclick="keyAdjust(${i},1)">+</button><button onclick="keyAdjust(${i},-1)">−</button></div>`).join('')}</div><label>Numéro de série<input id="keyserial" placeholder="Numéro gravé" autocomplete="off"></label><button class="wide" onclick="validateKey()">Tester la serrure</button>`}
else if(v.kind==='sliders'){content=`<div class="stack">${v.labels.map((x,i)=>`<label>${esc(x)} : <strong id="v${i}">${g.vals[i]}</strong><input type="range" min="${v.min[i]}" max="${v.max[i]}" value="${g.vals[i]}" oninput="adjust(${i},this.value)"><div class="row"><button class="smallbtn" onclick="nudge(${i},-1)">−</button><button class="smallbtn" onclick="nudge(${i},1)">+</button></div></label>`).join('')}</div><div class="card" id="measure"></div>${v.radio?'<button class="wide" id="radioSoundToggle" type="button" aria-pressed="false" onclick="toggleRadioSound()">Activer le signal sonore</button><small id="radioVoiceStatus" role="status"></small>':''}<button class="wide" onclick="validateSlider()">Tester les réglages</button>`}
else if(v.kind==='hack'){content=`<div class="terminal"><p>VAULT-TEC / TERMINAL</p><p>Tentatives restantes : ${v.limit-g.attempts}</p><div class="grid" style="--cols:2">${v.words.map(w=>`<button ${g.log.some(l=>l.word===w)?'disabled':''} onclick="guess('${w}')">${w}</button>`).join('')}</div><div class="log">${g.log.map(l=>`${l.word} · Similarité ${l.match}/${v.answer.length}`).join('<br>')||'> Identifiant requis'}</div></div>`}
else if(v.kind==='path'){content=`<p>Source S → relais 1, 2… → cible T. Cases noires bloquées. Appuyez sur une case voisine.</p>${v.maxMoves?`<p>Déplacements : ${g.path.length-1}/${v.maxMoves}</p>`:''}<div class="grid combatgrid" style="--cols:${v.n}">${Array.from({length:v.n*v.n},(_,i)=>{let b=v.blocked.includes(i),r=v.relays.indexOf(i),s=g.path.includes(i);return `<button class="${s?'selected':b?'covercell':''}" ${b?'disabled':''} onclick="pathClick(${i})" aria-label="case ${i}">${i===0?'S':i===v.n*v.n-1?'T':b?'×':r>=0?r+1:s?'•':'·'}</button>`}).join('')}</div><div class="row"><button onclick="pathUndo()">Retour</button><button onclick="pathReset()">Effacer</button></div><button class="wide" onclick="validatePath()">Valider le trajet</button>`}
else if(v.kind==='branch'){content=`<img class="portrait" src="${A}ai.webp"><button class="wide" onclick="dialogue('ai',3,()=>puzzle())">▶ Écouter l’interdiction</button><div class="stack"><button onclick="chooseBranch('obey')">Obéir à l’IA</button><button onclick="chooseBranch('defy')">Désobéir à l’IA</button></div>`}
else if(V6mini.includes(v.kind))content=miniHTML(v,g);
else if(v.kind==='blocked')content='<button class="wide" onclick="panel(\'MAP\')">Retour à la carte</button>';
let img=p==='radio'?'radio':null;render(`<div class="screen"><div class="row"><button onclick="leavePuzzle()">← Revenir au lieu</button><button onclick="restartPuzzle()">Recharger l’épreuve</button></div><h1>${esc(names[p])}</h1>${img?`<img class="portrait" src="${A+img}.webp" alt="">`:''}<div class="card"><p>${esc(v.prompt)}</p></div>${content}${hintButton(v)}</div>`,'MAP');if(v.kind==='sliders')updateMeasure()}
function leavePuzzle(){delete S.pending;save();if(variant?.kind==='combat'){resetCombatSnapshot();delete S.combatSnapshot;save()}stopAudio();room(S.last)}function restartPuzzle(){if(variant.kind==='combat'&&gameUi.combat&&gameUi.combat.turn>0)return pop('Recommencer le combat ?','La santé et les consommables reviennent à leur état au début de ce combat.',()=>{resetCombatSnapshot();startPuzzle(currentPuzzle)});if(variant.kind==='combat'){resetCombatSnapshot();return startPuzzle(currentPuzzle,true)}resetCurrentPuzzle()}
// Une proposition validée mais incorrecte coûte jusqu'à 5 PV, sans mort hors combat.
function recordPuzzleFailure(){
  const before=S.hp,loss=Math.min(5,Math.max(0,before-1));
  S.hp=before-loss;S.errors++;save();
  const hud=$('#residentSummary');if(hud)hud.textContent=`▣ ${S.name} · ♥ ${S.hp}/${maxHP()} · ◉ ${S.coins}`;
  beep(false);
  return loss>0?`<p class="puzzle-health-loss"><b>−${loss} PV</b> · Santé : ${before} → ${S.hp} PV</p>`:'<p class="puzzle-health-loss">Santé déjà au minimum : 1 PV. Aucune perte supplémentaire.</p>';
}
function bad(text,penalize=true){
  const consequence=penalize?recordPuzzleFailure():'';
  if(!penalize)beep(false);
  pop(penalize?'Échec de validation':'Manipulation invalide',`<p>${esc(text)}</p>${consequence}`,null,true);
}
function validateCode(){let values=[...document.querySelectorAll('.answer')].map(e=>norm(e.value));let val=values.join('');if(values.every(Boolean)&&val===norm(variant.answer))success();else bad('Le code ou l’une des informations ne correspond pas. Vérifiez le document et l’ordre des éléments.')}
function orderAdd(x){gameUi.selected.push(x);puzzle()}function orderBack(){gameUi.selected.pop();puzzle()}function orderReset(){gameUi.selected=[];puzzle()}
function validateOrder(){if(gameUi.selected.length!==variant.answer.length)return bad('La séquence est incomplète.');if(gameUi.selected.every((x,i)=>x===variant.answer[i]))success();else bad('L’ordre ne respecte pas toutes les contraintes. Vous pouvez corriger votre séquence.')}
function adjust(i,x){gameUi.vals[i]=Number(x);onRadioGesture();savePuzzle();$('#v'+i).textContent=x;updateMeasure()}function nudge(i,d){let x=Math.max(variant.min[i],Math.min(variant.max[i],gameUi.vals[i]+d));document.querySelectorAll('input[type=range]')[i].value=x;adjust(i,x)}
function updateMeasure(){if(radioPuzzleActive())syncRadioSound();let v=variant,g=gameUi,e=$('#measure');if(!e)return;let a=g.vals;if(v.radio){let amp=Math.max(0,100-Math.abs(a[0]-v.target[0])*2),noise=Math.min(100,Math.abs(a[1]-v.target[1])*3);e.innerHTML=`Amplitude ${amp}% · Parasites ${noise}%<div class="bar"><span style="width:${amp}%"></span></div><svg class="wave" viewBox="0 0 300 60"><polyline fill="none" stroke="#9eff91" stroke-width="2" points="${Array.from({length:100},(_,i)=>`${i*3},${30+Math.sin(i*.4)*(amp/5)+(Math.random()-.5)*noise/3}`).join(' ')}"/></svg>`}else if(v.reactor)e.innerHTML=`Pression P : ${2*a[0]+a[1]} / ${v.measure[0]}<br>Température T : ${a[1]+2*a[2]} / ${v.measure[1]}<br>Flux F : ${a[0]+a[2]} / ${v.measure[2]}`;else e.textContent='Total : '+a.reduce((x,y)=>x+y,0)}
function keyAdjust(i,d){let g=gameUi;g.vals[i]=Math.max(0,Math.min(6,g.vals[i]+d));$('#v'+i).textContent=g.vals[i];$('#pin'+i).style.height=(15+g.vals[i]*10)+'%';savePuzzle()}
function validateKey(){if(gameUi.vals.every((x,i)=>x===variant.target[i])&&norm($('#keyserial').value)==='K317')success();else bad('Le profil des cinq pistons ou le numéro de série ne correspond pas à la clé.') }
function validateSlider(){if(gameUi.vals.every((x,i)=>x===variant.target[i]))success();else bad(variant.radio?'Signal instable. Visez une amplitude de 100 % et l’absence de parasites.':'Paramètres non conformes. Comparez les valeurs aux contraintes.')}
function guess(word){let v=variant,g=gameUi;if(word===v.answer)return success();if(!v.words.includes(word)||g.log.some(l=>l.word===word)||g.attempts>=v.limit)return;let match=similarity(word,v.answer);g.attempts++;g.log.push({word,match});const consequence=recordPuzzleFailure();if(g.attempts>=v.limit){pop('Terminal verrouillé',`Similarité : ${match}/${v.answer.length}. Les ${v.limit} essais sont épuisés. Une nouvelle série de mots sera générée.${consequence}`,()=>startPuzzle(currentPuzzle,true),true)}else{puzzle();pop('Mot de passe refusé',`${match} lettre(s) correctement positionnée(s). Il reste ${v.limit-g.attempts} tentative(s).${consequence}`,null,true)}}
function adjacent(a,b,n){return Math.abs(a%n-b%n)+Math.abs(Math.floor(a/n)-Math.floor(b/n))===1}
function pathClick(i){let v=variant,g=gameUi,last=g.path.at(-1);if(i===last)return;if(v.maxMoves&&g.path.length-1>=v.maxMoves)return toast('Limite de déplacements atteinte. Revenez en arrière ou recommencez.');if(!adjacent(last,i,v.n)||v.blocked.includes(i)||g.path.includes(i)){return bad('Choisissez une case voisine, libre et non déjà traversée.',false)}let r=v.relays.indexOf(i);if(r>=0&&v.relays.slice(0,r).some(x=>!g.path.includes(x)))return bad('Les relais doivent être traversés dans leur ordre numérique.',false);g.path.push(i);puzzle()}
function pathUndo(){if(gameUi.path.length>1)gameUi.path.pop();puzzle()}function pathReset(){gameUi.path=[0];puzzle()}
function validatePath(){let v=variant,g=gameUi;if(g.path.at(-1)===v.n*v.n-1&&v.relays.every(x=>g.path.includes(x)))success();else bad('Le chemin doit atteindre T après avoir traversé tous les relais.')}
function chooseBranch(b){if(S.branch)return branchRoute(S.branch);if(!['obey','defy'].includes(b))return;pop(b==='obey'?'Obéir au système ?':'Désobéir au système ?',b==='obey'?'Vous gagnez la confiance de l’IA mais devrez contourner la surveillance.':'La sécurité vous détectera. R-46 appréciera votre courage.',()=>{if(S.branch)return branchRoute(S.branch);S.branch=b;if(b==='obey')S.ai+=2;else{S.ai-=2;S.mercer+=2}save();dialogue('ai',b==='obey'?4:5,()=>b==='obey'?dialogue('r46',0,()=>branchRoute(b)):dialogue('security',1,()=>branchRoute(b)))})}
function branchRoute(b){currentPuzzle='branch';let old=S.puzzleStates?.branch;variant=b==='obey'?(old?.v?.kind==='path'&&old.v.n===8?old.v:infiltrationMake()):{kind:'combat',prompt:'Le robot de sécurité vous a identifié. Battez-le pour accéder à B-7.',enemy:'Robot de sécurité',type:'security',ehp:75,hint:'Prenez un couvert. Les attaques coûtent deux points d’action.'};gameUi=(b==='obey'&&old?.v?.kind==='path'&&old.v.n===8&&old.g)||{path:[0],log:[],selected:[],hint:0,vals:[]};if(variant.kind==='combat')initCombat(variant);puzzle()}
const REGULAR_COMBAT={
  security:{hp:75,base:23,power:38,steps:2,start:7},
  mutant:{hp:100,base:29,power:45,steps:3,start:6},
  atlas:{hp:120,base:30,power:50,steps:2,start:7}
};
function regularCombatStats(v=variant){return REGULAR_COMBAT[v?.type]||null}
function combatCovers(v,start){
  const pool=shuffle([6,7,9,11,12,13,16,17,18].filter(n=>n!==start));
  if(v.boss)return [shuffle([15,21])[0],...pool].slice(0,4);
  return [shuffle([15,21,16])[0],...pool.filter(n=>n!==16)].slice(0,4);
}
function initCombat(v){const stats=regularCombatStats(v);if(stats)v.ehp=stats.hp;if(v.boss)v.ehp=BOSS_HP;const enemyStart=v.boss?7:stats?.start??3;if(S.combatSnapshot?.p===currentPuzzle){S.hp=S.combatSnapshot.hp;S.rad=S.combatSnapshot.rad;S.items={...S.combatSnapshot.items}}S.combatSnapshot={p:currentPuzzle,hp:S.hp,rad:S.rad,items:{...S.items}};save();gameUi.combat={enemyHP:v.ehp,max:v.ehp,phase:1,phaseTurn:0,feedback:{kind:'ready',title:'À vous de jouer',detail:'Choisissez votre première action.',value:'Tour 1'},bossShots:0,exposed:false,danger:[],turn:0,heals:0,guard:false,enemyGuard:v.type==='atlas',charged:false,turnLocked:false,ap:actionPoints(),player:20,enemy:enemyStart,covers:combatCovers(v,enemyStart),log:[`Votre tour. ${actionPoints()} points d’action.`],snapshot:{hp:S.hp,rad:S.rad,items:{...S.items}}}}
function abandonCombat(){let c=S.combatSnapshot;if(c){S.hp=c.hp;S.rad=c.rad;S.items={...c.items};delete S.combatSnapshot;save()}}
function resetCombatSnapshot(){let c=gameUi.combat;if(c?.snapshot){S.hp=c.snapshot.hp;S.rad=c.snapshot.rad;S.items={...c.snapshot.items};save()}}
function combatDistance(a,b){return Math.abs(a%5-b%5)+Math.abs(Math.floor(a/5)-Math.floor(b/5))}
const COMBAT_RANGE=5,COMBAT_HEALS=2;
function securityCombat(){return variant?.type==='security'}
function mutantCombat(){return variant?.type==='mutant'||currentPuzzle==='mutant'}
function atlasCombat(){return variant?.type==='atlas'||currentPuzzle==='atlas'}
function bossCombat(){return !!variant?.boss||currentPuzzle==='boss'}
const BOSS_HP=300;
const BOSS_PHASES={
  1:{name:'Défense du noyau',floor:210,base:30,power:49,range:5,description:'La Sentinelle vous poursuit et tire à cinq cases. Protégez-vous derrière un couvert pour créer une ouverture tactique. Un tir chargé est annoncé avant son déclenchement.'},
  2:{name:'Surcharge',floor:90,base:25,power:58,counter:46,range:5,description:'Le bouclier réduit les tirs de moitié. Tirer dessus déclenche une riposte renforcée au prochain tour ennemi. Un kit le désactive ; bloquer la riposte crée une ouverture. Les décharges rouges traversent les couverts : sortez de la zone ou protégez-vous.'},
  3:{name:'Mode berserk',floor:0,base:36,power:68,range:5,description:'La Sentinelle tire même pendant la charge. Elle alterne tir et décharge de zone. Sortez des cases rouges : le couvert seul ne bloque pas la décharge.'}
};
function bossDanger(center){return Array.from({length:25},(_,i)=>i).filter(i=>combatDistance(i,center)<=1)}
function bossDamage(d,c){return c.enemyGuard?Math.ceil(d/2):d}
function advanceBossPhase(c){
 c.phase++;c.phaseTurn=0;c.exposed=false;c.charged=false;c.danger=[];c.bossShots=0;c.enemyGuard=c.phase===2;c.turnLocked=true;
 c.log.push('Phase '+c.phase+' : '+BOSS_PHASES[c.phase].name+'.');save();puzzle();
 pop(BOSS_PHASES[c.phase].name,`<div class="combat-modal combat-phase-modal"><div class="combat-modal-hero"><div class="combat-modal-portrait">${enemyVisual('portrait')}</div><div><span class="combat-modal-kicker">PHASE ${c.phase}/3</span><strong>${c.enemyHP}/${BOSS_HP} PV</strong><small>PV ennemis restants</small></div></div>${combatFeedbackHTML(c.feedback)}<div class="combat-modal-intent"><b>Nouvelle stratégie</b><p>${esc(BOSS_PHASES[c.phase].description)}</p></div><p class="muted">Vos PV : ${S.hp}/${maxHP()} · PA : ${c.ap}/${actionPoints()}. Aucun soin automatique.</p></div>`,()=>{c.turnLocked=false;puzzle()});
}
function applyCombatDamage(c,d){const floor=bossCombat()?BOSS_PHASES[c.phase].floor:0;const actual=Math.min(d,c.enemyHP-floor);c.enemyHP-=actual;return actual}
function bossEnemyActions(c,actions){
 const bp=BOSS_PHASES[c.phase],power=c.charged,shield=c.enemyGuard,oldPos=c.enemy,dist=combatDistance(c.player,c.enemy),t=c.phaseTurn+1;
 const prepare=!power&&(c.phase>=2||t%3===0);
 // A charge targets the player's current cell. It cannot retarget after the warning.
 if(!power){for(let n=0;n<2&&combatDistance(c.enemy,c.player)>bp.range-1;n++){
  let step=Array.from({length:25},(_,i)=>i).find(i=>i!==c.player&&adjacent(c.enemy,i,5)&&combatDistance(i,c.player)<combatDistance(c.enemy,c.player));
  if(step===undefined)break;c.enemy=step;
 }}
 actions.push(c.enemy===oldPos?'Déplacement : aucun.':`Déplacement : ${combatDistance(oldPos,c.enemy)} case(s) vers vous.`);
 let dmg=0,zone=power&&c.phase>=2;
 if(zone){
  if(c.danger.includes(c.player)){dmg=bp.power;actions.push('Décharge de zone : la protection du couvert est ignorée !');}
  else actions.push('Décharge esquivée : vous êtes sorti des cases rouges.');
 }else if(combatDistance(c.player,c.enemy)<=bp.range){
  dmg=power?bp.power:prepare&&c.phase===1?Math.ceil(bp.base*.65):bp.base;
  if(shield&&c.bossShots>0&&!power){dmg=bp.counter;actions.push('Riposte du bouclier : vos tirs sur le blindage ont déclenché une attaque renforcée !');}
  else actions.push(power?'Tir chargé : attaque puissante !':prepare?'Tir de couverture pendant la charge.':'Attaque normale.');
 }else actions.push('Tir évité : vous êtes hors de portée.');
 if(dmg>0){
  if(!zone&&c.covers.includes(c.player)){dmg=Math.ceil(dmg/2);actions.push('Couvert : dégâts divisés par deux.');}
  if(S.items.armor){dmg=Math.max(1,dmg-4);actions.push('Armure : dégâts réduits.');}
  if(c.guard){dmg=Math.ceil(dmg/4);actions.push('Protection : −75 % de dégâts.');}
 }
 if(!power&&dmg>0&&c.guard&&(c.covers.includes(c.player)||shield&&c.bossShots>0)){c.exposed=true;actions.push('Défense tactique réussie : prochain tir réussi +50 % de dégâts.');}
 c.enemyGuard=false;
 if(power){
  if(dmg===0||c.guard){c.exposed=true;actions.push('Ouverture tactique : prochain tir réussi +50 % de dégâts.');}
  c.charged=false;c.danger=[];
  if(c.phase===2){c.enemyGuard=true;actions.push('Bouclier réactivé : le prochain tir sur le blindage risque une riposte.');}
 }
 if(prepare){c.charged=true;if(c.phase>=2){c.danger=bossDanger(c.player);actions.push('Décharge annoncée : quittez les cases rouges au prochain tour.');}else actions.push('Tir chargé annoncé au prochain tour.');}
 c.phaseTurn++;c.bossShots=0;return dmg;
}
function enemyRange(power=false){return bossCombat()?BOSS_PHASES[gameUi.combat?.phase||1].range:atlasCombat()?4:mutantCombat()?(power?2:1):securityCombat()&&!power?4:3}
function powerWarning(){return bossCombat()?(gameUi.combat.phase>=2?'Décharge annoncée : quittez les cases rouges ou protégez-vous. Le couvert ne bloque pas la décharge.':'Tir puissant annoncé : éloignez-vous à plus de cinq cases ou protégez-vous.') :atlasCombat()?'Atlas charge son canon. Éloignez-vous à plus de quatre cases, utilisez un couvert ou protégez-vous. Une impulsion électrique interrompt la charge.':mutantCombat()?'Éloignez-vous à plus de trois cases ou protégez-vous. Le mutant prépare un bond violent.':'Protégez-vous, cherchez un couvert ou éloignez-vous à plus de trois cases.'}
function combatAccuracy(c){return Math.min(98,Math.max(65,92+sp('perception')-3*Math.max(0,combatDistance(c.player,c.enemy)-2)))}
function enemyVisualKey(){if(variant?.boss||currentPuzzle==='boss'){let phase=gameUi.combat?.phase||1;return 'sentinelle_noyau'+(phase>1?'_phase'+phase:'');}if(atlasCombat())return 'robot_atlas';if(mutantCombat())return 'mutant_b7';if(securityCombat()||currentPuzzle==='branch')return 'robot_securite';return null}
function enemyVisual(kind){let key=enemyVisualKey(),name=esc(variant?.enemy||'Ennemi');if(!key)return kind==='sprite'?'◆':'';let sprite=kind==='sprite',src=A+'ennemis/'+key+(sprite?'_sprite.png':'_portrait.jpg');return `<img class="enemy-${kind}" src="${src}" alt="${name}" ${sprite?'draggable="false"':''} onerror="this.hidden=true;this.nextElementSibling.hidden=false"><span class="enemy-fallback" hidden>${sprite?'◆':name}</span>`}
// The combat HUD stays above the board on phones: every accepted action immediately updates it.
function combatSound(kind){
  const cfg={hit:[420,200,'triangle',.15],critical:[760,300,'triangle',.22],miss:[180,100,'sine',.17],guard:[280,510,'sine',.16],heal:[450,850,'sine',.22],kit:[650,250,'triangle',.22],move:[250,330,'sine',.07],hurt:[180,70,'triangle',.22],safe:[330,560,'sine',.14]}[kind];
  if(!cfg)return;
  let ctx,release,timer;
  const finish=()=>{clearTimeout(timer);release?.();if(ctx&&ctx.state!=='closed')ctx.close().catch(()=>{});};
  try{
    const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
    ctx=new AC();let o=ctx.createOscillator(),g=ctx.createGain(),now=ctx.currentTime;
    release=blockMusicForEffect();o.type=cfg[2];o.frequency.setValueAtTime(cfg[0],now);o.frequency.exponentialRampToValueAtTime(cfg[1],now+cfg[3]);g.gain.setValueAtTime(.035,now);g.gain.exponentialRampToValueAtTime(.001,now+cfg[3]);o.connect(g);g.connect(ctx.destination);o.onended=finish;o.start();o.stop(now+cfg[3]+.025);if(ctx.state==='suspended')ctx.resume().catch(finish);timer=setTimeout(finish,550);
  }catch{finish()}
}
function combatFeedback(c,kind,title,value,detail,play=true){
  c.feedback={kind,title,value,detail};
  if(play)combatSound(kind);
}
function combatMeter(label,n,total,type){
 return `<div class="combat-meter ${type}"><div class="combat-meter-label"><span>${esc(label)}</span><strong>${n} / ${total} <small>PV</small></strong></div><div class="combat-meter-track" role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${n}"><span style="width:${Math.max(0,Math.min(100,n/total*100))}%"></span>${type==='enemy-meter'&&bossCombat()?'<i style="left:30%"></i><i style="left:70%"></i>':''}</div></div>`;
}
function combatFeedbackHTML(f){
 f=f||{kind:'ready',title:'À vous de jouer',value:'Prêt',detail:'Choisissez une action.'};
 const icons={hit:'✦',critical:'✦',miss:'×',guard:'⛨',heal:'✚',kit:'⚡',move:'↗',hurt:'!',safe:'✓',ready:'▶'};
 return `<div class="combat-feedback feedback-${f.kind}" role="status" aria-live="polite" aria-atomic="true"><div class="feedback-main"><span class="feedback-icon" aria-hidden="true">${icons[f.kind]||'▶'}</span><b>${esc(f.title)}</b><strong>${esc(f.value)}</strong></div><div class="feedback-detail">${esc(f.detail)}</div></div>`;
}
function combatHTML(){
 let c=gameUi.combat,d=combatDistance(c.player,c.enemy),boss=bossCombat(),pa=actionPoints(),heals=Math.max(0,Math.min(COMBAT_HEALS-c.heals,S.items.stimpak||0)),disabled=c.turnLocked||!S.hp||!c.enemyHP,shield=c.enemyGuard,charged=c.charged;
 const action=(act,name,cost,detail,off,cls)=>`<button class="combat-action ${cls}" type="button" onclick="combatAct('${act}')" ${disabled||off?'disabled':''}><span>${name}</span><span class="action-cost">${cost} PA</span><small>${detail}</small></button>`;
 let status=[];
 if(charged)status.push('<span class="combat-status urgent">⚠ '+(c.danger?.length?'Décharge de zone annoncée':'Attaque puissante annoncée')+'</span>');
 if(shield)status.push('<span class="combat-status caution">'+(boss?'Bouclier · risque de riposte':'Blindage ennemi')+'</span>');
 if(c.exposed)status.push('<span class="combat-status positive">Ouverture +50 %</span>');
 if(c.guard)status.push('<span class="combat-status positive">Protection active</span>');
 const enemyNote=boss?BOSS_PHASES[c.phase].description:atlasCombat()?'Atlas peut avancer de deux cases et tire à quatre cases. Le kit inflige 28 dégâts, désactive le blindage et interrompt une charge.':mutantCombat()?'Le mutant avance jusqu’à trois cases et frappe au contact. Son bond peut atteindre trois cases.':'Le robot avance, tire à distance et peut renforcer son blindage.';
 return `<section class="combat-shell" aria-label="Combat"><div class="combat-hud">
 <div class="combat-toolbar"><button class="combat-return" onclick="leavePuzzle()">← Lieu</button><button onclick="restartPuzzle()">Recommencer</button><button onclick="combatRules()">Règles</button>${musicControl()}</div>
 <div class="combat-identity"><strong>${esc(variant.enemy)}</strong><span>Tour ${c.turn+1}</span></div>
 ${boss?`<div class="combat-phase"><span>Phase ${c.phase}/3</span><b>${esc(BOSS_PHASES[c.phase].name)}</b><div class="phase-segments" aria-hidden="true">${[1,2,3].map(n=>`<i class="${n<c.phase?'past':n===c.phase?'current':''}"></i>`).join('')}</div></div>`:''}
 ${combatMeter('PV ennemi',c.enemyHP,c.max,'enemy-meter')}
 ${combatMeter('Vos PV',S.hp,maxHP(),'player-meter')}
 <div class="combat-pa"><b>Points d’action</b><div class="pa-segments" aria-hidden="true">${Array.from({length:pa},(_,n)=>`<i class="${n<c.ap?'available':''}"></i>`).join('')}</div><strong>${c.ap}/${pa}</strong></div>
 ${combatFeedbackHTML(c.feedback)}
 ${status.length?`<div class="combat-status-row">${status.join('')}</div>`:''}
 </div>
 <div class="combat-main">
 ${charged?`<div class="combat-warning" role="alert">${esc(powerWarning())}</div>`:''}
 ${shield?`<div class="combat-warning shield-warning">${boss?'Tirs divisés par deux. Un kit annule le bouclier et sa riposte.':atlasCombat()?'Tirs divisés par deux. Le kit désactive le blindage.':'Tirs divisés par deux. Le kit contourne le blindage.'}</div>`:''}
 <div class="combat-field-info"><span>Distance : <b>${d}</b></span><span>Précision : <b>${d<=COMBAT_RANGE?combatAccuracy(c)+' %':'hors portée'}</b></span></div>
 <div class="grid combatgrid combat-board" style="--cols:5">${Array.from({length:25},(_,i)=>{let danger=c.danger?.includes(i),cover=c.covers.includes(i),player=i===c.player,enemy=i===c.enemy;return `<button class="${player?'player':enemy?'enemy':cover?'covercell':''}${cover?' has-cover':''}${danger?' danger-cell':''}${enemy&&['hit','critical','kit'].includes(c.feedback?.kind)?' hit-cell':''}${player&&c.feedback?.kind==='hurt'?' hurt-cell':''}" ${disabled||c.ap<1||enemy||!adjacent(c.player,i,5)?'disabled':''} onclick="moveCombat(${i})" aria-label="${enemy?esc(variant.enemy):player?'Votre position':'Case '+(i+1)}${cover?' — couvert':''}${danger?' — zone dangereuse':''}">${player?'VOUS':enemy?enemyVisual('sprite'):danger?'⚠':cover?'▧':'·'}${player&&cover?'<span class="player-cover" aria-hidden="true">▧</span>':''}${player&&danger?'<span class="player-danger" aria-hidden="true">⚠</span>':''}</button>`}).join('')}</div>
 <div class="combat-board-legend"><span>↗ 1 PA / case</span><span>▧ Couvert</span><span>Portée 5</span></div>
 <div class="combat-actions">
 ${action('shoot','⚔ Attaquer',2,d<=COMBAT_RANGE?'Tirer sur l’ennemi':'Hors de portée',c.ap<2||d>COMBAT_RANGE,'action-attack')}
 ${action('guard','⛨ Se protéger',1,c.guard?'Protection active':'−75 % de dégâts',c.ap<1||c.guard,'action-guard')}
 ${action('heal','✚ Stimpak',1,`+30 PV · ${heals} disponible${heals===1?'':'s'}`,c.ap<1||!heals||S.hp>=maxHP(),'action-heal')}
 ${action('repair','⚡ Kit',1,`${S.items.repair||0} en stock · ${atlasCombat()?28:18} dégâts`,c.ap<1||!S.items.repair||d>COMBAT_RANGE,'action-kit')}
 </div>
 <button class="wide combat-end-turn" onclick="enemyTurn()" ${disabled?'disabled':''}>Terminer le tour <span>→</span></button>
 <details class="combat-info"><summary>Stratégie de l’ennemi</summary><p>${esc(enemyNote)}</p><p>${esc(variant.prompt)}</p></details>
 <details class="combat-info"><summary>Journal des actions</summary><div class="log">${c.log.slice(-12).map(esc).join('<br>')}</div></details>
 </div></section>`;
}
function moveCombat(i){
 let c=gameUi.combat;if(!c||c.turnLocked||!S.hp||!c.enemyHP||!Number.isInteger(i)||i<0||i>24||i===c.player)return;
 if(c.ap<1||i===c.enemy||!adjacent(c.player,i,5))return toast('Choisissez une case voisine libre.');
 c.player=i;c.ap--;c.log.push('Déplacement.');combatFeedback(c,'move','Déplacement','−1 PA',c.covers.includes(i)?'Vous êtes à couvert.':c.danger?.includes(i)?'Attention : case dangereuse !':'Nouvelle position.');puzzle();
}
function combatAct(act){
 let c=gameUi.combat;if(!c||c.turnLocked||!S.hp||!c.enemyHP)return;
 let dist=combatDistance(c.player,c.enemy);
 if(act==='shoot'){
  if(c.ap<2||dist>COMBAT_RANGE)return;c.ap-=2;
  if(bossCombat()&&c.enemyGuard)c.bossShots++;
  if(rnd(1,100)>combatAccuracy(c)){c.log.push('Attaque manquée.');combatFeedback(c,'miss','Attaque manquée','0 dégât','2 PA utilisés. Aucun PV ennemi perdu.');return puzzle()}
  let d=10+(S.items.weapon?5:0)+(dist<=2?Math.floor(sp('force')/2):Math.floor(sp('perception')/2))+rnd(0,3);
  let critical=rnd(1,100)<=2*(sp('chance')-1),shield=c.enemyGuard,opening=bossCombat()&&c.exposed;
  if(critical)d=Math.ceil(d*1.5);
  if((securityCombat()||atlasCombat())&&c.enemyGuard){d=Math.ceil(d/2);c.log.push('Blindage du robot : dégâts réduits de moitié.')}
  if(bossCombat()){if(c.enemyGuard)c.log.push('Blindage du noyau : dégâts réduits de moitié. Riposte annoncée.');d=bossDamage(d,c);if(c.exposed){d=Math.ceil(d*1.5);c.exposed=false;c.log.push('Ouverture tactique : +50 % de dégâts.');}}
  d=applyCombatDamage(c,d);c.log.push(`${critical?'Coup critique':'Attaque'} : ${d} dégâts.`);
  combatFeedback(c,critical?'critical':'hit',critical?'Coup critique !':'Attaque réussie !',`−${d} PV`,`Ennemi : ${c.enemyHP}/${c.max} PV · 2 PA utilisés${shield?' · Blindage':''}${opening?' · Ouverture':''}.`,c.enemyHP>0);
 }else if(act==='guard'){
  if(!c.ap||c.guard)return;c.ap--;c.guard=true;c.log.push('Protection active : −75 % de dégâts.');
  combatFeedback(c,'guard','Protection activée','−75 %','Protection jusqu’au prochain tour ennemi · 1 PA.');
 }else if(act==='heal'){
  if(!c.ap||!S.items.stimpak||c.heals>=COMBAT_HEALS||S.hp>=maxHP())return;
  c.ap--;S.items.stimpak--;c.heals++;let before=S.hp;S.hp=Math.min(maxHP(),S.hp+30);
  c.log.push(`Stimpak : +${S.hp-before} PV.`);combatFeedback(c,'heal','Soin utilisé',`+${S.hp-before} PV`,`Santé : ${S.hp}/${maxHP()} PV · 1 PA.`);
 }else if(act==='repair'){
  if(!c.ap||!S.items.repair||dist>COMBAT_RANGE)return;
  c.ap--;S.items.repair--;let damage=atlasCombat()?28:18,shield=c.enemyGuard,charge=c.charged;
  damage=applyCombatDamage(c,damage);c.log.push(`Impulsion de désactivation : ${damage} dégâts.`);
  if(atlasCombat()){if(c.enemyGuard)c.log.push('Blindage Atlas neutralisé.');if(c.charged)c.log.push('Charge du canon interrompue.');c.enemyGuard=false;c.charged=false;}
  else if(bossCombat()&&c.enemyGuard){c.enemyGuard=false;c.bossShots=0;c.log.push('Bouclier du noyau neutralisé : riposte annulée.');}
  combatFeedback(c,'kit','Kit utilisé',`−${damage} PV`,`Ennemi : ${c.enemyHP}/${c.max} PV · 1 PA${shield&&!c.enemyGuard?' · Bouclier désactivé':''}${charge&&!c.charged?' · Charge interrompue':''}.`,c.enemyHP>0);
 }else return;
 save();if(bossCombat()&&c.phase<3&&c.enemyHP<=BOSS_PHASES[c.phase].floor)return advanceBossPhase(c);
 if(!c.enemyHP){c.turnLocked=true;puzzle();S.stats.wins++;if(S.hp<5)award('near');return success()}puzzle();
}
function enemyTurn(){
 let c=gameUi.combat;if(!c||c.turnLocked||!c.enemyHP||!S.hp)return;
 c.turnLocked=true;let actions=[],dist=combatDistance(c.player,c.enemy),power=!!c.charged,prepare=!power&&(c.turn+1)%3===0,oldPos=c.enemy,oldHP=S.hp;
 let boss=bossCombat(),dmg=0;
 if(boss){dmg=bossEnemyActions(c,actions);}
 else{
 let security=securityCombat(),mutant=mutantCombat(),atlas=atlasCombat(),stats=regularCombatStats(),range=enemyRange(power),defend=(security||atlas)&&!power&&!prepare&&(c.turn+1)%4===2;
 if(mutant)prepare=prepare&&dist<=3;
 c.enemyGuard=false;
 if(!power){let steps=stats?.steps??1;for(let n=0;n<steps;n++){let choices=Array.from({length:25},(_,i)=>i).filter(i=>i!==c.player&&adjacent(c.enemy,i,5));let distance=combatDistance(c.enemy,c.player);if(distance>range){let step=choices.find(i=>combatDistance(i,c.player)<distance);if(step===undefined)break;c.enemy=step}else if((security&&distance<=1)||(atlas&&distance<=2)){let step=choices.find(i=>combatDistance(i,c.player)>distance);if(step!==undefined)c.enemy=step}else break}}
 if(mutant&&power&&dist>1&&dist<=3){let step=Array.from({length:25},(_,i)=>i).find(i=>i!==c.player&&adjacent(c.enemy,i,5)&&combatDistance(i,c.player)<dist);if(step!==undefined)c.enemy=step}
 actions.push(c.enemy===oldPos?'Déplacement : aucun.':combatDistance(c.player,c.enemy)>dist?'Déplacement : le robot recule pour garder ses distances.':`Déplacement : ${combatDistance(oldPos,c.enemy)} case(s) vers vous.`);
 let base=stats?.base??12;
 if(defend){c.enemyGuard=true;actions.push('Action : active son blindage. Un tir de couverture reste possible.');}
 if(prepare){c.charged=true;actions.push(mutant?'Action : prépare un bond et peut frapper au contact.':'Action : charge une attaque puissante et peut tirer pendant la charge.');}
 if(combatDistance(c.player,c.enemy)<=range){dmg=power?(stats?.power??Math.ceil(base*1.75)):defend||prepare?Math.ceil(base*.65):base;actions.push(mutant?(power?'Action : bond et coup violent !':prepare?'Action : coup de griffes pendant la préparation.':'Action : coup de griffes au contact.'):(power?'Action : attaque puissante !':defend||prepare?'Action : tir de couverture.':'Action : attaque normale.'));if(c.covers.includes(c.player)){dmg=Math.ceil(dmg/2);actions.push('Couvert : dégâts divisés par deux.')}if(S.items.armor){dmg=Math.max(1,dmg-4);actions.push('Armure : dégâts réduits.')}if(c.guard){dmg=Math.ceil(dmg/4);actions.push('Protection : −75 % de dégâts.')}}
 else actions.push(power?'Action : attaque puissante évitée, vous êtes hors de portée.':'Action : aucune attaque, vous êtes hors de portée.');
 if(power){c.charged=false;c.danger=[];}
 }
 S.hp=Math.max(0,S.hp-dmg);let loss=oldHP-S.hp;c.log.push(...actions,`Dégâts reçus : ${loss}.`);c.turn++;c.ap=actionPoints();c.guard=false;
 let dead=!S.hp, intention=c.charged?`Attaque puissante au prochain tour ennemi. ${powerWarning()}`:c.enemyGuard?(boss?'Bouclier actif : les tirs déclenchent une riposte. Le kit peut le neutraliser.':'Blindage actif : vos tirs seront réduits de moitié pendant votre tour.'):'Aucune attaque puissante annoncée.';
 if(c.charged)c.log.push('Attention : attaque puissante au prochain tour ennemi.');
 if(dead){S.deaths++;S.errors++;beep(false)}
 combatFeedback(c,loss?'hurt':'safe',dead?'Vous êtes tombé':loss?'Tour ennemi terminé':'Aucun dégât reçu',loss?`−${loss} PV`:'0 PV',`Votre santé : ${S.hp}/${maxHP()} PV · Tour ${c.turn} terminé.`,!dead);
 save();puzzle();
 pop(variant.enemy,`<div class="combat-modal"><div class="combat-modal-hero"><div class="combat-modal-portrait">${enemyVisual('portrait')}</div><div class="combat-modal-damage ${loss?'damaged':'unhurt'}"><span class="combat-modal-kicker">TOUR ENNEMI ${c.turn}</span><strong>${loss?'−'+loss:'0'} <small>PV</small></strong><span>${dead?'Combat perdu':loss?'Dégâts reçus':'Vous n’avez perdu aucun PV'}</span></div></div>
 <div class="combat-modal-health">${combatMeter('Vos PV',S.hp,maxHP(),'player-meter')}<small>Santé : ${oldHP} → ${S.hp} PV</small></div>
 ${!dead?`<div class="combat-modal-intent ${c.charged?'danger-intent':c.enemyGuard?'shield-intent':''}"><b>${c.charged?'⚠ Attaque annoncée':c.enemyGuard?'Bouclier actif':'Prochain tour'}</b><p>${esc(intention)}</p></div>`:''}
 <div class="combat-modal-report"><b>Actions de l’ennemi</b><ul>${actions.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>
 ${dead?'<p class="combat-dead-note">Le combat redémarrera sans perdre votre progression précédente.</p>':''}</div>`,()=>{if(dead){resetCombatSnapshot();S.hp=Math.max(S.hp,Math.min(70,maxHP()));delete S.combatSnapshot;save();startPuzzle(currentPuzzle,true)}else{c.turnLocked=false;puzzle()}},dead);
 $('#okpop').textContent=dead?'Recommencer le combat':'À mon tour';
}

const reward={radio:[0,'contact'],hack:[1,'hack'],cipher:[0,'decode'],gate:[0,'vault'],fusion:[0,'fusion'],power:[0],timeline:[1],holo1:[0],safe:[2],anomaly:[0],key:[1,'archive'],branch:[0],medical:[0,'med'],protocol:[1],holo2:[0],decode2:[1],witness:[0],mutant:[2,'mutant'],network:[1],relay:[1],factory:[5,'factory'],atlas:[3,'atlas'],coordinates:[0,'secret'],holo3:[0],backup:[0],contain:[0],combine:[0],reactor:[0],rescue:[0,'mercer'],boss:[0]};
function success(){let p=currentPuzzle;if(has(p))return room(S.last);const before=specialEarned();const points=hintXP(p);(S.xpByPuzzle??={})[p]=points;S.done[p]=true;if(p==='radio')stopRadioSound();if(p==='cipher'||p==='gate')S.docs.accessNorth=true;if(p==='rescue')S.docs.neuralBackup=true;delete (S.puzzleStates??={})[p];delete S.pending;delete S.combatSnapshot;let [coins,ach]=reward[p]||[0];S.coins+=coins;if(ach)award(ach);if(p==='branch'){if(S.branch==='obey'){S.coins+=2;coins+=2;award('ghost')}else{S.items.repair++;award('robot')}}if(p==='atlas'){S.items.armor=1;award('robot')}if(p==='mutant'){S.rad=Math.min(50,S.rad+10);S.hp=Math.min(maxHP(),S.hp);S.items.radaway++}if(p==='power')S.hp=maxHP();if(p==='rescue')S.mercer+=3;if(['holo1','holo2','holo3'].every(has))award('holo');let docmap={holo1:'officeDoc',anomaly:'archiveDoc',decode2:'computerDoc',network:'serverDoc',relay:'relayDoc',atlas:'atlasDoc',holo3:'secretDoc',combine:'dataDoc'};if(docmap[p])S.docs[docmap[p]]=true;save();beep();let message={radio:'Signal verrouillé. Une transmission de Vault-Tec a été interceptée.',cipher:'Message décodé. Le mot d’ordre est enregistré : ACCÈS NORD.',gate:'Identification validée. La porte est maintenant accessible.',fusion:'Cœur installé. Reste à distribuer l’énergie.',power:'L’éclairage principal est rétabli. Les autres salles sont accessibles.',anomaly:'La salle B-7 est confirmée. Accès par les archives ou les conduits.',key:'Serrure ouverte. L’IA interdit pourtant l’accès à B-7.',branch:'Accès à B-7 déverrouillé.',medical:'R-46, Daniel Mercer, était le seul sujet viable.',network:'Liaison neuronale restaurée. Un nouveau signal répond.',factory:'Module de production récupéré. Rapportez-le au marchand.',coordinates:'Installation secrète ajoutée à la carte.',backup:'Programme de sauvegarde récupéré.',rescue:'L’intégrité neuronale du sujet R-46 a été restaurée. La conscience de Daniel est désormais isolée du système central. Sa survie ne dépend plus directement de l’intelligence artificielle.',boss:'La Sentinelle du noyau est neutralisée. Les conséquences de vos décisions se dessinent.'}[p]||'Épreuve validée. La progression a été enregistrée.';pop(p==='rescue'?'CONSCIENCE SAUVEGARDÉE':'Épreuve réussie',`<p>${esc(message)}</p>${variant?.kind==='combat'&&gameUi.combat?`<div class="combat-victory"><b>Ennemi neutralisé · 0/${gameUi.combat.max} PV</b><p>Votre santé : ${S.hp}/${maxHP()} PV · ${gameUi.combat.turn+1} tour(s)</p></div>`:''}${p==='rescue'?'<div class="card gold">Nouvelle possibilité débloquée : votre intervention pourra modifier l’issue de votre aventure. Sauvegarde enregistrée dans DATA.</div>':''}${coins?`<p class="goldtext">+${coins} capsules</p>`:''}${progressionNote(before,points)}`,()=>afterSuccess(p))}
function afterSuccess(p){if(p==='radio')return dialogue('ai',0,()=>room('gas'));if(p==='gate')return openGate();if(p==='fusion')return dialogue('ai',2,()=>dialogue('security',2,()=>room('generator')));if(p==='holo1')return dialogue('doctor',0,()=>dialogue('doctor',1,()=>dialogue('doctor',2,()=>room('office'))));if(p==='holo2')return dialogue('doctor',1,()=>room('computer'));if(p==='medical')return dialogue('ai',6,()=>room('lab'));if(p==='network')return dialogue('r46',1,()=>dialogue('r46',2,()=>dialogue('r46',3,()=>dialogue('ai',7,relationChoice))));if(p==='holo3')return dialogue('doctor',3,()=>dialogue('r46',4,()=>dialogue('ai',8,technologyChoice)));if(p==='contain')return dialogue('ai',9,()=>dialogue('security',3,()=>room('sas')));if(p==='boss'){if(validTechnology(S.technology)&&[1,2].includes(resolveEnding(S)))return dialogue('ai',10,finishStory);return finishStory();}room(S.last)}
function relationChoice(){if(S.relation)return panel('MAP');view='choice';render(`<div class="screen"><img class="portrait" src="${A}r46.webp"><h1>À qui faire confiance ?</h1><p>R-46 vous demande de chercher les installations extérieures. Le système affirme qu’il constitue une menace.</p><div class="stack"><button onclick="setRelation('mercer')">Faire confiance à Daniel</button><button onclick="setRelation('ai')">Maintenir la coopération avec l’IA</button><button onclick="setRelation('neutral')">Ne faire confiance à personne</button></div></div>`)}
function setRelation(k){if(S.relation||!['mercer','ai','neutral'].includes(k))return;if(!S.relation){S.relation=k;if(k==='mercer'){S.mercer+=2;S.items.repair++}else if(k==='ai'){S.ai+=2;S.items.stimpak++}else S.coins++;save()}pop('Décision enregistrée',k==='mercer'?'Daniel vous indique une réserve contenant un kit.':k==='ai'?'Le système autorise l’accès à une réserve de Stimpaks.':'Vous récupérez une capsule dans une armoire de secours.',()=>{if(S.quest&&!S.factoryNotified){S.factoryNotified=true;save();pop('Nouvelle destination','L’usine Nuka-Cola est désormais accessible depuis la carte.',()=>panel('MAP'))}else panel('MAP')})}
// V6.4 : décisions irréversibles, dénouement calculé à partir de la sauvegarde.
const TECHNOLOGY_CHOICES=Object.freeze({destroy:'Cette technologie est trop dangereuse. Elle doit disparaître.',save:'Cette technologie pourrait permettre de sauver des vies.',control:'Cette technologie représente un pouvoir que personne ne devrait laisser échapper.'});
function validTechnology(k){return typeof k==='string'&&Object.prototype.hasOwnProperty.call(TECHNOLOGY_CHOICES,k)}
function technologyChoice(){if(S.finished)return ending(S.ending,false);if(validTechnology(S.technology))return has('boss')?finishStory():room('secret');if(!has('holo3'))return panel('MAP');stopAudio();view='technology';render(`<div class="screen"><img class="portrait" src="${A}secret.webp" alt="Corps synthétiques dans l’installation secrète"><h1>Une découverte troublante</h1><p>Vous venez de découvrir une technologie capable de transférer une conscience humaine dans un corps synthétique. Que pensez-vous de cette découverte ?</p><div class="stack">${Object.entries(TECHNOLOGY_CHOICES).map(([k,label])=>`<button onclick="setTechnology('${k}')">${esc(label)}</button>`).join('')}</div></div>`)}
function setTechnology(k){if(!S||S.finished||!has('holo3')||validTechnology(S.technology)||!validTechnology(k))return;S.technology=k;save();pop('Décision enregistrée','Votre position sur cette découverte est enregistrée.',()=>has('boss')?finishStory():room('secret'))}
function resolveEnding(state){if(state.branch==='obey'&&state.relation==='ai')return 4;if(state.technology==='control')return 3;if(state.done?.rescue)return 2;return 1;}
function finishStory(){if(!S||!has('boss'))return;if(S.finished)return ending(S.ending,false);if(!validTechnology(S.technology))return technologyChoice();return ending(resolveEnding(S),true)}
function ending(n,commit){if(commit&&S.finished)return ending(S.ending,false);stopAudio();if(commit){tick();S.finished=true;S.ending=n;let m=meta();m.ends[n]=true;write('meta:'+profile,m);if(n===1)award('end1');if(n===2)award('end2');if(S.coins>=15)award('rich');if(!S.deaths)award('alive');if(!S.hints)award('nohint');if(S.elapsed<5400000)award('fast');if(keyDocs.every(k=>S.readDocs?.[k]))award('documents');if(Object.keys(meta().ends).length===4)award('all');save()}stamp=null;view='ending';let [name,desc]=endings[n-1];render(`<img class="cover" src="${A}end${n}.webp"><div class="screen endtext"><small>DÉNOUEMENT ${n}/4</small><h1>${name}</h1><div class="card"><small>Résumé du dénouement</small><p>${esc(desc)}</p><button class="wide" onclick="playSequence('narrator',${n})">↻ Réécouter le dénouement</button></div>${n===2?voiceCard('r46',5,'Réécouter le message de Daniel'):''}${n===4?voiceCard('ai',11,'Réécouter le message de l’IA'):''}<div class="card gold"><h2>Bilan de ${esc(S.name)}</h2><p>Temps de jeu actif : ${fmt(S.elapsed)}<br>Épreuves : ${Object.keys(S.done).length}/${Object.keys(names).length}<br>Erreurs : ${S.errors}<br>Indices : ${S.hints}<br>Morts : ${S.deaths}<br>Capsules : ${S.coins}<br>Hauts faits : ${Object.keys(meta().ach).length}/25<br>Fins découvertes : ${Object.keys(meta().ends).length}/4</p></div><div class="stack"><button onclick="panel('SUCCÈS')">Voir les hauts faits</button><button onclick="showTitle()">Retour au menu principal</button></div></div>`);if(commit)playSequence('narrator',n)}
// Back navigation on browsers is kept inside the app when possible; all screens have visible return controls.
modal.addEventListener('click',e=>{if(e.target===modal){const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)return}});
const v6Hints={
radio:['Un signal puissant n’est pas nécessairement un signal de qualité. Observez les deux indicateurs.','Ajustez d’abord la fréquence pour atteindre une amplitude de 100 %, puis le gain pour éliminer les parasites.'],
hack:['Chaque tentative apporte une information utile. Ne choisissez pas les mots au hasard.','Comparez les lettres occupant la même position. Éliminez les mots incompatibles avec les scores obtenus.'],
cipher:['Le disque fourni dans votre matériel permet de faire correspondre deux alphabets.','Alignez les deux lettres indiquées. Repérez chaque lettre du message sur le disque intérieur et lisez son équivalent sur le disque extérieur.','Le message déchiffré est « ACCES NORD ».'],
gate:['Les deux informations demandées ont déjà été rencontrées au cours de votre aventure.','Consultez votre carte métallique pour l’identifiant et votre transmission déchiffrée dans DATA.'],
fusion:['Les apparences peuvent être trompeuses. Examinez attentivement votre cœur de fusion.','Dévissez le capuchon du cœur de fusion et examinez son noyau intérieur.','Le code est F731.'],
power:['Toute l’énergie disponible doit être utilisée. Une seule des trois valeurs est déjà connue.','Soustrayez l’énergie nécessaire à la ventilation du total. Répartissez le reste entre archives et dortoirs en respectant l’écart.'],
timeline:['Certains témoignages permettent de déterminer directement la position d’un résident.','Identifiez le premier et le dernier résident, puis utilisez la relation entre les deux autres.'],
holo1:['Le code recherché ne se trouve pas dans le terminal informatique.','Examinez l’étiquette de l’holobande physique HOLO-01.'],
safe:['Le superviseur a choisi deux dates importantes de l’histoire de l’abri.','Consultez HOLO-01 dans DATA. Relevez le jour de la condamnation des sorties, puis celui du début de l’expérience.'],
anomaly:['Le plan officiel ne révèle pas toutes les installations. Examinez le rapport de maintenance.','Consultez les observations techniques au bas du rapport imprimé.','Salle B7 · Surconsommation 7 % · Orientation SUD.'],
key:['Chaque encoche de la clé correspond à un piston de la serrure.','À l’aide d’une règle, mesurez les cinq encoches du manche vers la pointe. Relevez également le numéro gravé.','Pistons : 2, 5, 3, 6, 4. Numéro K317.'],
branch:['Repérez les zones de surveillance avant de tracer votre itinéraire.','Traversez les relais dans leur ordre numérique, en évitant les cases interdites.'],
medical:['Un bon résultat médical dans une catégorie ne compense pas un mauvais résultat dans une autre.','Éliminez les résidents qui ne respectent pas le premier critère, puis appliquez le second.','R-46 · T22 · 76 bpm.'],
protocol:['Commencez par placer les opérations dont la position est certaine.','Considérez le contrôle d’intégrité et l’isolement comme un bloc. Placez la copie et le scan avant ce bloc.'],
holo2:['Le matériel récupéré contient plusieurs supports de stockage. Identifiez celui qui correspond au terminal.','Recherchez HOLO-02, symbole rond, et examinez son étiquette.'],
decode2:['Le matériel utilisé pour déchiffrer la première transmission peut de nouveau vous être utile.','Alignez les lettres indiquées et lisez chaque équivalent sur le disque extérieur.','CONSCIENCE COPIÉE.'],


relay:['Cherchez à déterminer l’angle d’une antenne sans connaître les deux autres.','Soustrayez A+B du total pour obtenir C. Utilisez B−C pour déterminer B, puis calculez A.'],

coordinates:['La transmission cryptée dissimule une référence géographique.','Utilisez le disque de décodage. Reportez les coordonnées sur votre carte physique.','G SIX.'],
holo3:['Chaque holobande possède un symbole distinctif.','Recherchez l’holobande portant le symbole carré et examinez son étiquette.'],


combine:['L’ordre de lecture ne correspond pas à l’ordre de récupération des holobandes.','Associez chaque symbole au verso de la carte à une holobande. Une même holobande peut être utilisée plusieurs fois.','9M2V6T · 7K4X9R · 3P8N5C · 9M2V6T.'],
reactor:['Les trois équations sont liées. Essayez d’éliminer une inconnue.','Soustrayez T de P pour obtenir 2(A−C). Utilisez F=A+C pour déterminer A et C, puis B.'],
rescue:null};

function hintXP(p){if(['mutant','atlas','boss'].includes(p)||(p==='branch'&&S.branch==='defy'))return 25;return [25,20,15,0][Math.min(3,S.hintLevels?.[p]||0)]}
function assistanceIntro(){S.assistanceSeen=true;save();pop('Système d’assistance','<p>Chaque épreuve possède trois indices progressifs. Sans indice : 25 XP. Premier : 20 XP. Deuxième : 15 XP. Troisième (solution) : 0 XP.</p><p>Les indices restent disponibles gratuitement après révélation. Les règles de combat sont gratuites.</p><p>Une mauvaise réponse validée coûte 5 PV, sans jamais descendre sous 1 PV.</p>',enterAdventure)}
function questJournal(){return S.quest?`<div class="card gold"><h2>Mission du marchand</h2><p>${S.returned?'Terminée':has('factory')?'Module récupéré : retournez voir le marchand.':has('network')?'L’usine Nuka-Cola est accessible sur la carte.':'Mission acceptée. L’usine sera accessible après la salle des serveurs.'}</p></div>`:''}
function readHolo(i){let texts={1:[0,1,2],2:[1,2],3:[3]};pop('HOLO-0'+i,texts[i].map(j=>voiceCard('doctor',j)).join(''))}
extra.accessNorth='Transmission déchiffrée';docs.accessNorth='Mot d’ordre : ACCES NORD.';extra.neuralBackup='Sauvegarde neuronale R-46';docs.neuralBackup='Conscience de Daniel isolée du système central.';
function hintButton(v){if(['combat','branch','blocked'].includes(v.kind))return v.kind==='combat'?'<button class="wide" onclick="combatRules()">Règles du combat · gratuites</button>':'';let n=S.hintLevels?.[currentPuzzle]||0;return `<div class="card"><small>Récompense actuelle : ${hintXP(currentPuzzle)} XP · Échec de validation : −5 PV</small>${Array.from({length:n},(_,i)=>`<button class="wide" onclick="showHint(${i+1})">Relire l’indice ${i+1}</button>`).join('')}${n<3?`<button class="wide" onclick="hint()">Révéler l’indice ${n+1}</button>`:''}</div>`}
function solutionGrid(a,n,fmt=x=>x?'■':'·'){return `<div class="grid v6grid" style="--cols:${n}">${a.map(x=>`<span>${esc(fmt(x))}</span>`).join('')}</div>`}
function restoreHintText(n){let v=variant,g=gameUi,p=currentPuzzle,h=v6Hints[p]||[v.hint,v.kind==='path'?'Suivez les relais dans l’ordre. Un trajet valide passe par la case ligne '+(Math.floor(v.solutionPath[1]/v.n)+1)+', colonne '+(v.solutionPath[1]%v.n+1)+'.':v.kind==='order'?'Commencez par '+v.answer.slice(0,2).join(' puis ')+'.':'Relevez les informations utiles dans le dossier.'];if(n<3)return h[n-1]||v.hint;if(h[2])return h[2];if(p==='gate')return 'Identifiant : '+S.id+' · Mot d’ordre : ACCES NORD';if(v.kind==='sliders')return v.labels.map((x,i)=>x+' : '+v.target[i]).join(' · ');if(v.kind==='order')return v.answer.join(' → ');if(v.kind==='code'||v.kind==='hack')return v.answer;return v.hint}
function showHint(n){if(n>(S.hintLevels?.[currentPuzzle]||0))return;let v=variant;if(n===3&&v.kind==='path')return pop('Indice 3',solutionGrid(Array.from({length:v.n*v.n},(_,i)=>v.solutionPath.includes(i)?v.solutionPath.indexOf(i)+1:0),v.n,x=>x||'·'));pop('Indice '+n,esc(restoreHintText(n)))}
function hint(){let p=currentPuzzle,n=(S.hintLevels?.[p]||0)+1;if(n>3||['combat','branch','blocked'].includes(variant.kind))return;pop('Révéler l’indice '+n,`<p>La récompense passera à ${[25,20,15,0][n]} XP.</p>${variant.kind==='packing'?`<p>${n===3?'Tous les lots restants seront placés et verrouillés.':n===2?'Deux lots supplémentaires seront placés et verrouillés.':'Un lot supplémentaire sera placé et verrouillé.'}</p>`:''}<button class="wide" onclick="modal.close()">Annuler</button>`,()=>{(S.hintLevels??={})[p]=n;S.hints++;if(variant.kind==='packing')preparePackingState(variant,gameUi,n);save();puzzle();showHint(n)});$('#okpop').textContent='Confirmer';modal.oncancel=e=>{e.preventDefault();modal.close()}}
function savePuzzle(){if(S&&variant&&currentPuzzle&&!has(currentPuzzle)&&!['combat','branch','blocked'].includes(variant.kind)){(S.puzzleStates??={})[currentPuzzle]={v:variant,g:gameUi};save()}}
function resetCurrentPuzzle(){let v=variant;if(v.kind==='logic'&&gameUi.lockUntil>Date.now())return toast('Terminal temporairement verrouillé.');let attempts=v.kind==='logic'&&!gameUi.lockUntil?gameUi.attempts:0;gameUi=initUI(v);gameUi.attempts=attempts;puzzle()}
function combatRules(){pop('Règles du combat','<p>Déplacement orthogonal : 1 PA. Attaque : 2 PA, portée de 5 cases, risque de manquer. La distance et la perception influencent la précision ; la force augmente les dégâts à courte distance.</p><p>Protection : 1 PA, réduit les dégâts reçus de 75 % jusqu’au prochain tour. Le couvert divise les dégâts par deux. Stimpak : 1 PA, 30 PV, maximum deux par combat selon le stock. Kit : 1 PA, 18 dégâts, portée 5.</p><p>Terminez votre tour pour recharger les PA. Les robots avancent jusqu’à deux cases avant de tirer et peuvent maintenir un tir réduit lorsqu’ils chargent ou se protègent. Le robot de sécurité tire à quatre cases, recule au contact et active parfois un blindage qui réduit les tirs de moitié (le kit le contourne). Le mutant avance jusqu’à trois cases par tour, frappe au contact et prépare un bond pouvant atteindre trois cases. Une attaque puissante est annoncée un tour à l’avance : protégez-vous ou éloignez-vous. La Sentinelle possède 300 PV partagés sur trois phases (70 % puis 30 %). Aucun PV ni PA gratuit au changement de phase. En phase 2, le bouclier réduit les tirs et riposte si vous tirez dessus : le kit peut annuler la riposte et la protection crée une ouverture. En phase 3, les attaques s’enchaînent. Les décharges rouges ignorent les couverts : quittez les cases marquées ou protégez-vous. Contre la Sentinelle, se protéger derrière un couvert, bloquer la riposte ou éviter / bloquer une décharge crée une ouverture : le prochain tir réussi inflige 50 % de dégâts supplémentaires. Un compte rendu apparaît après chaque tour ennemi. Les règles sont gratuites.</p>')}
function zoneComplete(r){if(!r.p.length||!r.p.every(has)||r.id==='core'||r.id==='server'&&!S.relation)return;S.zoneNotified??={};if(S.zoneNotified[r.id])return;S.zoneNotified[r.id]=true;save();let next=rooms.find(x=>x.id!==r.id&&unlocked(x)&&x.p.some(p=>!has(p)&&!['factory','backup','rescue'].includes(p)));pop('Zone terminée',next?'Toutes les épreuves de cette zone sont terminées. Consultez la carte et rejoignez '+esc(next.name)+'.':'Toutes les épreuves de cette zone sont terminées. Consultez la carte pour poursuivre.',()=>panel('MAP'))}
// Distinct secondary hotspots remain inspectable independently of puzzle completion.
const sideHotspots={maintenance:[[1,'maintPanel','Panneau électrique','Le panneau distribue le courant vers les installations.'],[2,'maintPipe','Conduits techniques','Des gaines parcourent la salle. Certaines semblent inutilisées.'],[4,'maintNotes','Relevés de maintenance','Le rapport physique contient les observations techniques.']],isolation:[[1,'isolationLog','Registre des entretiens','Des entretiens ont été consignés dans le registre.'],[3,'isolationWindow','Vitre de surveillance','La vitre est opaque. Des traces subsistent sur le cadre.']],atlas:[[1,'atlasLocker','Armurerie','Le dépôt contient des équipements militaires.'],[2,'atlasCrate','Caisse militaire','Une caisse vide, marquée Atlas.']]};
for(const [id,entries] of Object.entries(sideHotspots)){for(const [i,k,label,body] of entries){const r=roomBy(id);if(r?.hot[i])r.hot[i][0]=k;extra[k]=label;docs[k]=body}}
const primaryHotspots=new Map();for(const r of rooms){const seen=new Set();for(let i=0;i<r.hot.length;i++){const p=r.hot[i][0];if(!names[p])continue;if(!seen.has(p)){seen.add(p);continue}const k='inspect_'+r.id+'_'+i;extra[k]=names[p]+' · élément du décor';docs[k]='Cet élément est associé aux installations de la salle. L’épreuve principale se trouve dans la zone dédiée.';r.hot[i][0]=k}}
// Existing saved games retain their earned XP and get the decoded message in DATA.
const resume61=resume;resume=function(p){let state=read('save:'+p,null);if(state){if(state.done?.cipher){state.docs??={};state.docs.accessNorth=true}if(state.done?.rescue){state.docs??={};state.docs.neuralBackup=true}write('save:'+p,state)}return resume61(p)};

const miniKinds={witness:'logic',network:'circuit',factory:'packing',backup:'nonogram',contain:'lights',rescue:'taquin'};
const V6mini=['logic','circuit','packing','nonogram','lights','taquin'];
const claims=['F et C ont des statuts opposés.','D et C disent tous les deux la vérité.','D et F disent tous les deux la vérité.','B et E mentent tous les deux.','Au moins l’un des témoignages B et F est vrai.','H et G ont le même statut.','H et A ont le même statut.','Au moins l’un des témoignages D et B est faux.'];
const rot=m=>((m<<1)&15)|(m>>3), glyph=m=>['·','╵','╶','└','╷','│','┌','├','╴','┘','─','┴','┐','┤','┬','┼'][m];
function nb(i,d,n){let x=i%n,y=Math.floor(i/n),dx=[0,1,0,-1][d],dy=[-1,0,1,0][d];return x+dx<0||x+dx>=n||y+dy<0||y+dy>=n?-1:i+dx+dy*n}
// Circuits certifiés hors ligne : une seule composante alimentée possible par grille,
// 27 à 34 composants utiles et 12 leurres. Les orientations des leurres n'ont pas d'importance.
const NEURAL_CIRCUITS=[{"network":[4,2,10,10,12,6,8,3,10,12,6,9,3,12,0,0,3,11,10,12,5,6,12,6,10,14,9,5,5,3,9,0,3,10,9,5,0,0,0,0,0,0,1,0,0,0,0,0,0],"tiles":[4,2,10,10,12,6,8,3,10,12,6,9,3,12,11,12,3,11,10,12,5,6,12,6,10,14,9,5,5,3,9,0,3,10,9,5,9,5,7,10,0,11,1,3,5,0,12,6,10],"source":1,"ends":[42,0,6]},{"network":[6,12,6,12,0,0,0,1,5,5,5,0,0,0,6,9,5,3,10,8,0,7,12,7,12,0,0,0,5,3,9,3,12,0,0,3,10,10,12,5,4,0,0,2,10,9,3,9,0],"tiles":[6,12,6,12,13,10,6,1,5,5,5,11,12,0,6,9,5,3,10,8,14,7,12,7,12,3,10,3,5,3,9,3,12,9,13,3,10,10,12,5,4,10,0,2,10,9,3,9,0],"source":43,"ends":[7,40,19]},{"network":[0,6,10,12,0,0,0,6,11,12,3,12,0,0,3,8,5,2,9,0,0,4,6,11,12,0,0,0,3,9,6,9,0,0,0,6,12,3,12,0,0,0,1,3,10,9,0,0,0],"tiles":[0,6,10,12,3,0,12,6,11,12,3,12,7,11,3,8,5,2,9,0,11,4,6,11,12,7,6,0,3,9,6,9,14,0,14,6,12,3,12,14,7,0,1,3,10,9,0,11,0],"source":21,"ends":[15,17,42]},{"network":[0,0,0,0,6,12,0,0,0,0,6,9,5,0,0,0,0,3,8,3,12,0,0,0,6,10,12,5,0,0,0,7,12,7,9,0,0,6,9,5,3,12,0,0,3,8,1,2,9],"tiles":[0,0,0,0,6,12,7,5,7,5,6,9,5,0,0,3,3,3,8,3,12,5,0,0,6,10,12,5,5,5,14,7,12,7,9,0,0,6,9,5,3,12,12,9,3,8,1,2,9],"source":47,"ends":[46,18,45]},{"network":[2,12,0,0,0,0,0,6,9,0,6,10,12,0,3,14,12,1,0,3,12,6,9,5,0,0,6,9,3,8,7,10,10,9,0,6,10,9,6,12,0,0,3,10,10,9,1,0,0],"tiles":[2,12,0,0,3,14,6,6,9,11,6,10,12,7,3,14,12,1,0,3,12,6,9,5,7,11,6,9,3,8,7,10,10,9,14,6,10,9,6,12,14,11,3,10,10,9,1,11,9],"source":29,"ends":[46,17,0]},{"network":[0,6,8,0,0,0,0,0,3,12,0,0,0,0,6,10,9,0,0,0,0,5,6,12,6,14,12,0,3,9,3,13,5,3,12,6,12,6,9,3,12,5,1,3,9,2,10,9,1],"tiles":[14,6,8,0,3,5,6,0,3,12,12,6,6,11,6,10,9,12,5,6,0,5,6,12,6,14,12,9,3,9,3,13,5,3,12,6,12,6,9,3,12,5,1,3,9,2,10,9,1],"source":45,"ends":[2,42,48]},{"network":[0,6,12,0,0,6,8,6,9,1,6,12,3,12,3,12,6,9,1,6,9,0,3,13,6,10,11,12,0,0,3,9,0,6,9,0,0,0,0,6,9,4,0,0,0,0,3,10,9],"tiles":[6,6,12,7,9,6,8,6,9,1,6,12,3,12,3,12,6,9,1,6,9,0,3,13,6,10,11,12,9,5,3,9,3,6,9,10,0,3,9,6,9,4,7,12,0,11,3,10,9],"source":9,"ends":[41,18,6]},{"network":[6,10,12,6,8,0,0,3,12,3,9,0,0,0,6,13,6,12,0,0,0,5,3,13,5,0,0,0,5,6,9,3,12,0,0,5,3,12,4,5,0,0,3,8,3,9,3,10,8],"tiles":[6,10,12,6,8,12,11,3,12,3,9,0,12,0,6,13,6,12,0,6,5,5,3,13,5,9,5,5,5,6,9,3,12,14,5,5,3,12,4,5,5,10,3,8,3,9,3,10,8],"source":38,"ends":[43,48,4]},{"network":[2,10,10,10,10,12,4,6,12,6,10,14,9,5,5,5,7,12,3,12,5,5,3,9,5,0,3,9,1,6,10,9,0,0,0,0,3,12,0,0,0,0,0,0,1,0,0,0,0],"tiles":[2,10,10,10,10,12,4,6,12,6,10,14,9,5,5,5,7,12,3,12,5,5,3,9,5,0,3,9,1,6,10,9,0,7,9,14,3,12,6,7,3,3,13,12,1,12,0,14,7],"source":6,"ends":[44,0,28]},{"network":[6,10,12,6,10,10,12,5,6,9,1,6,14,9,1,3,10,12,5,3,12,0,0,0,3,13,2,9,0,0,0,0,3,12,0,0,0,6,12,6,9,0,0,0,1,3,9,0,0],"tiles":[6,10,12,6,10,10,12,5,6,9,1,6,14,9,1,3,10,12,5,3,12,9,0,11,3,13,2,9,6,3,0,14,3,12,14,13,6,6,12,6,9,9,0,7,1,3,9,9,10],"source":14,"ends":[26,44,10]},{"network":[0,0,0,0,0,0,0,0,6,12,0,0,0,4,0,5,3,12,4,0,5,6,9,0,3,9,0,5,3,14,10,14,10,12,5,4,3,12,5,4,5,5,3,10,9,3,9,3,9],"tiles":[14,0,0,14,6,13,9,14,6,12,9,12,5,4,10,5,3,12,4,0,5,6,9,13,3,9,12,5,3,14,10,14,10,12,5,4,3,12,5,4,5,5,3,10,9,3,9,3,9],"source":13,"ends":[39,35,18]},{"network":[4,2,10,12,0,6,12,3,10,12,3,12,1,5,0,0,3,14,9,6,9,0,0,0,3,14,9,0,6,10,10,10,9,0,0,5,6,10,10,10,8,0,3,9,0,0,0,0,0],"tiles":[4,2,10,12,14,6,12,3,10,12,3,12,1,5,5,7,3,14,9,6,9,9,0,9,3,14,9,6,6,10,10,10,9,3,10,5,6,10,10,10,8,0,3,9,7,0,9,12,7],"source":12,"ends":[1,0,40]}];
function circuitRotationCost(from,to){for(let k=0;k<4;k++){if(from===to)return k;from=rot(from)}return Infinity}
function circuitMake(){
  const b=NEURAL_CIRCUITS[rnd(0,NEURAL_CIRCUITS.length-1)];
  let network=[...b.network],tiles=[...b.tiles];
  const terminals=shuffle([b.source,...b.ends]);let source=terminals[0],ends=terminals.slice(1);
  // Rotation globale sans changer la topologie ni la solution.
  for(let n=rnd(0,3);n;n--){
    const transform=i=>(i%7)*7+6-Math.floor(i/7);
    function rotateGrid(g){let next=Array(49).fill(0);g.forEach((v,i)=>next[transform(i)]=rot(v));return next}
    network=rotateGrid(network);tiles=rotateGrid(tiles);source=transform(source);ends=ends.map(transform);
  }
  const initial=tiles.map((m,i)=>{
    if(!m||i===source||ends.includes(i))return m;
    let options=[...new Set([m,rot(m),rot(rot(m)),rot(rot(rot(m)))])];
    if(network[i]&&options.length>1)options=options.filter(x=>x!==network[i]);
    return options[rnd(0,options.length-1)];
  });
  const target=network.map((m,i)=>m||initial[i]);
  const minimum=initial.reduce((sum,m,i)=>sum+circuitRotationCost(m,target[i]),0);
  return {kind:'circuit',circuitVersion:2,prompt:'Rétablissez le réseau neuronal : faites pivoter les composants pour relier la source S aux trois récepteurs R. Aucun connecteur alimenté ne doit rester ouvert. Certains composants ne servent à rien. Les rotations sont limitées.',initial,target,source,ends,limit:minimum+18};
}
// The current travels only through mutually connected ports. An open end does
// not block electricity in other connected branches, but still prevents validation.
function circuitTrace(v,a){
  const powered=new Set([v.source]),q=[v.source],leakMasks=Array(a.length).fill(0);let leaks=0;
  while(q.length){
    const i=q.shift();
    for(let d=0;d<4;d++)if(a[i]&(1<<d)){
      const j=nb(i,d,7);
      if(j<0||!(a[j]&(1<<((d+2)%4)))){leakMasks[i]|=1<<d;leaks++;continue}
      if(!powered.has(j)){powered.add(j);q.push(j)}
    }
  }
  return {powered,open:leaks>0,leaks,leakMasks,receivers:v.ends.filter(i=>powered.has(i)).length};
}
function circuitOK(v,a){const t=circuitTrace(v,a);return !t.open&&t.receivers===v.ends.length}
function circuitBoard(v,a,readOnly=false){
  const t=circuitTrace(v,a),dirs=['north','east','south','west'],dirLabels=['nord','est','sud','ouest'];
  return `<div class="neural-grid" role="group" aria-label="Réseau neuronal">${a.map((m,i)=>{
    const source=i===v.source,receiver=v.ends.indexOf(i),terminal=source||receiver!==-1,
      powered=t.powered.has(i),klass='neural-cell'+(m?' has-pipe':' empty')+(powered?' powered':'')+(terminal?' terminal-cell':''),
      label=source?'Source S':receiver!==-1?'Récepteur R'+(receiver+1):'Composant';
    const ports=dirs.map((d,k)=>m&(1<<k)?`<i class="pipe-arm ${d}${t.leakMasks[i]&(1<<k)?' leak':''}" aria-hidden="true"></i>`:'').join('');
    const inn=m?`${ports}<i class="pipe-hub" aria-hidden="true"></i>${terminal?`<span class="pipe-terminal">${source?'S':'R'+(receiver+1)}</span>`:''}`:'';
    const desc=m?`${label}, ligne ${Math.floor(i/7)+1}, colonne ${i%7+1}, ${powered?'alimenté':'non alimenté'}, connecteurs ${dirLabels.filter((_,k)=>m&(1<<k)).join(', ')}${t.leakMasks[i]?', fuites : '+dirLabels.filter((_,k)=>t.leakMasks[i]&(1<<k)).join(', '):''}`:'Case vide';
    const at=`class="${klass}" aria-label="${esc(desc)}" data-neural-cell="${i}" data-powered="${powered}" data-leaks="${t.leakMasks[i]}"`;
    return readOnly?`<div ${at}>${inn}</div>`:`<button type="button" ${at} onclick="miniClick(${i})" ${!m||terminal?'disabled':''}>${inn}</button>`;
  }).join('')}</div>`;
}
function circuitHTML(v,g){
  const t=circuitTrace(v,g.cells);
  return `<div class="neural-status"><span>Rotations : <b>${g.rotations}/${v.limit}</b></span><span>Récepteurs : <b>${t.receivers}/${v.ends.length}</b></span><span class="neural-leak-count ${t.leaks?'has-leaks':''}">Fuites : <b>${t.leaks}</b></span></div>${circuitBoard(v,g.cells)}<div class="neural-legend"><span><i class="legend-pipe inactive"></i> Non alimenté</span><span><i class="legend-pipe active"></i> Courant actif</span><span><i class="legend-pipe leak"></i> Fuite</span></div><button class="wide" onclick="miniValidate()">Valider</button>`;
}
function normalizeShape(p){let x=Math.min(...p.map(c=>c[0])),y=Math.min(...p.map(c=>c[1]));return p.map(([a,b])=>[a-x,b-y])}
function packingMake(){let shapes=[[[0,0],[1,0],[0,1]],[[2,0],[3,0],[4,0],[5,0]],[[1,1],[2,1],[3,1],[3,2]],[[4,1],[5,1],[5,2],[5,3]],[[0,2],[1,2],[2,2],[0,3],[0,4]],[[4,2],[4,3],[3,3],[3,4]],[[1,3],[2,3],[1,4],[2,4]],[[0,5],[1,5],[2,5],[3,5]],[[4,4],[5,4],[4,5],[5,5]]]; // exact partition of 36
let transform=(x,y)=>[x,y];let flip=rnd(0,1),turn=rnd(0,3);shapes=shapes.map(p=>p.map(([x,y])=>{if(flip)x=5-x;for(let i=0;i<turn;i++)[x,y]=[5-y,x];return [x,y]}));shapes=shuffle(shapes);let solution=Array(36).fill(-1);shapes.forEach((p,k)=>p.forEach(([x,y])=>solution[y*6+x]=k));let pieces=shapes.map(p=>{p=normalizeShape(p);for(let n=rnd(0,3);n;n--)p=normalizeShape(p.map(([x,y])=>[-y,x]));return p});return {kind:'packing',packingVersion:3,prompt:'Un premier lot est déjà chargé et verrouillé. Sélectionnez un lot, pivotez-le puis touchez sa case d’ancrage (repère dans son aperçu). Remplissez les 36 cases sans superposition.',pieces,solution}}
function packSolutionPlacement(v,k){
  const coords=v.solution.flatMap((id,i)=>id===k?[[i%6,Math.floor(i/6)]]:[]);
  const x=Math.min(...coords.map(p=>p[0])),y=Math.min(...coords.map(p=>p[1]));
  return {index:k,anchor:y*6+x,shape:normalizeShape(coords),cells:coords.map(([a,b])=>b*6+a)};
}
function packHintCount(v,n){return [1,2,4,v.pieces.length][Math.max(0,Math.min(3,n||0))]}
function packLocked(v,k){return Array.isArray(v.locked)?v.locked.includes(k):v.fixed?.index===k}
function preparePackingState(v,g,level=S?.hintLevels?.factory||0){
  // Reading order is stable for the saved puzzle. Hints already purchased are
  // restored on reload and restart, never charged twice.
  const order=[...new Set(v.solution)],k=order[0];
  const base=packSolutionPlacement(v,k);
  v.packingVersion=3;v.fixed={index:k,anchor:base.anchor,shape:base.shape};
  v.locked=order.slice(0,packHintCount(v,level));
  v.prompt='Un premier lot est déjà chargé et verrouillé. Les indices peuvent placer d’autres lots. Sélectionnez un lot, pivotez-le puis touchez sa case d’ancrage (repère dans son aperçu). Remplissez les 36 cases sans superposition.';
  const placements=v.locked.map(id=>packSolutionPlacement(v,id));
  const lockedCells=new Set(placements.flatMap(p=>p.cells));
  g.placed??={};if(!Array.isArray(g.pieces)||g.pieces.length!==v.pieces.length)g.pieces=JSON.parse(JSON.stringify(v.pieces));
  for(const [id,pos] of Object.entries(g.placed)){
    if(packLocked(v,Number(id)))continue;
    const piece=g.pieces[id];
    if(!piece||piece.some(([dx,dy])=>lockedCells.has((Math.floor(pos/6)+dy)*6+pos%6+dx)))delete g.placed[id];
  }
  for(const p of placements){g.pieces[p.index]=p.shape.map(c=>[...c]);g.placed[p.index]=p.anchor}
  if(packLocked(v,g.active)||!g.pieces[g.active])g.active=g.pieces.findIndex((_,i)=>!packLocked(v,i)&&g.placed[i]===undefined);
  if(g.active<0)g.active=g.pieces.findIndex((_,i)=>!packLocked(v,i));
}
const PACK_LOT_COLORS=['#e59a56','#4db6a6','#9b86d2','#e1bf53','#6399d9','#d07891','#8eb863','#ba8d68','#a4b7c8'];
const packLotLetter=k=>String.fromCharCode(65+k);
function packLotStyle(k){return `--lot-color:${PACK_LOT_COLORS[k%PACK_LOT_COLORS.length]}`}
function packingPreview(p,k,selected=false){
  const w=Math.max(...p.map(c=>c[0]))+1,h=Math.max(...p.map(c=>c[1]))+1;
  return `<span class="pack-piece-preview" style="--piece-cols:${w};--piece-rows:${h};${packLotStyle(k)}" aria-hidden="true">${Array.from({length:w*h},(_,i)=>{const a=i%w,b=Math.floor(i/w),fill=p.some(c=>c[0]===a&&c[1]===b);return `<i class="pack-preview-cell${fill?' filled':''}${selected&&i===0?' anchor':''}"></i>`}).join('')}</span>`;
}
function packingBoardHTML(v,board,readOnly=false){
  return `<div class="pack-board${readOnly?' pack-board-answer':''}" role="group" aria-label="${readOnly?'Plan de chargement, solution':'Plateau de chargement'}">${board.map((k,i)=>{
    const filled=k>=0,fixed=filled&&packLocked(v,k),klass='pack-board-cell'+(filled?' filled':' empty')+(fixed?' fixed':''),
      style=filled?packLotStyle(k):'',label=filled?`Lot ${packLotLetter(k)}${fixed?', verrouillé':''}`:'Case libre';
    const at=`class="${klass}" style="${style}" data-lot="${k}" aria-label="${esc('Ligne '+(Math.floor(i/6)+1)+', colonne '+(i%6+1)+' : '+label)}"`;
    const content=filled?`<span>${packLotLetter(k)}</span>`:'';
    return readOnly?`<div ${at}>${content}</div>`:`<button type="button" ${at} onclick="miniClick(${i})">${content}</button>`;
  }).join('')}</div>`;
}
function packingHTML(v,g){
  const placed=Object.keys(g.placed).length,active=g.active,board=packingBoard(g),hasActive=!!g.pieces[active]&&!packLocked(v,active);
  return `<div class="pack-status"><span>Lots chargés <b>${placed}/${g.pieces.length}</b></span><span>Cases occupées <b>${board.filter(x=>x>=0).length}/36</b></span></div>
  <div class="pack-catalog" role="group" aria-label="Lots à charger">${g.pieces.map((p,i)=>{
    const fixed=packLocked(v,i),loaded=g.placed[i]!==undefined,selected=hasActive&&i===active;
    return `<button type="button" class="pack-lot${selected?' active':''}${fixed?' fixed':''}" style="${packLotStyle(i)}" aria-pressed="${selected}" aria-label="Lot ${packLotLetter(i)}, ${fixed?'verrouillé':loaded?'chargé':'à placer'}" onclick="packSelect(${i})" ${fixed?'disabled':''}><span class="pack-lot-head">LOT ${packLotLetter(i)} <i class="lot-color-dot" aria-hidden="true"></i></span><span class="pack-preview-stage">${packingPreview(p,i,selected)}</span><small>${fixed?(v.fixed?.index===i?'🔒 Fixe':'🔒 Indice'):loaded?'✓ Chargé':'À placer'}</small></button>`;
  }).join('')}</div>
  ${hasActive?`<div class="pack-toolbar"><span class="pack-active-label" style="${packLotStyle(active)}"><i class="lot-color-dot" aria-hidden="true"></i> Lot ${packLotLetter(active)}</span><button type="button" onclick="packRotate()">↻ Pivoter</button><button type="button" onclick="packRemove()" ${g.placed[active]===undefined?'disabled':''}>Retirer</button></div>
  <p class="pack-anchor-help"><i class="pack-anchor-icon" aria-hidden="true"></i> Le repère indique la case d’ancrage du lot sélectionné.</p>`:'<div class="card gold">Chargement complet. Validez le plateau pour terminer l’épreuve.</div>'}
  ${packingBoardHTML(v,board)}<button class="wide" onclick="miniValidate()">Valider</button>`;
}
function packingSolutionHTML(v){
  return `<p>Tous les lots sont correctement chargés et verrouillés. Fermez cet indice, puis validez le plateau.</p>${packingBoardHTML(v,v.solution,true)}`;
}
function packingHintHTML(v,g,n){
  if(n===3)return packingSolutionHTML(v);
  const order=[...new Set(v.solution)],ids=order.slice(packHintCount(v,n-1),packHintCount(v,n));
  const names=ids.map(packLotLetter).join(' et ');
  return `<p>Lot${ids.length>1?'s':''} ${names} ${ids.length>1?'chargés et verrouillés':'chargé et verrouillé'}. Les autres lots compatibles sont conservés.</p>${packingBoardHTML(v,packingBoard(g),true)}`;
}
function clues(a){let r=[],n=0;for(let x of [...a,0]){if(x)n++;else if(n){r.push(n);n=0}}return r.length?r:[0]}
function nonoCount(rows,cols){let all=Array.from({length:256},(_,n)=>Array.from({length:8},(_,i)=>(n>>i)&1)), opts=rows.map(c=>all.filter(a=>String(clues(a))===String(c))), co=cols.map(c=>all.filter(a=>String(clues(a))===String(c)));let count=0;function dfs(y,c){if(count>=2)return;if(y===8){count++;return}for(let row of opts[y]){let next=c.map((a,x)=>a.filter(b=>b[y]===row[x]));if(next.every(a=>a.length))dfs(y+1,next)}}dfs(0,co);return count}
function nonogramMake(){for(let k=0;k<200;k++){let target=Array.from({length:64},()=>rnd(0,99)<55?1:0),rows=Array.from({length:8},(_,y)=>clues(target.slice(y*8,y*8+8))),cols=Array.from({length:8},(_,x)=>clues(target.filter((_,i)=>i%8===x)));if(nonoCount(rows,cols)===1)return {kind:'nonogram',prompt:'Reconstituez la mémoire : les nombres indiquent les groupes de cases actives, séparés par au moins une case vide. Touchez pour remplir ou marquer une croix selon le mode choisi.',target,rows,cols}}let target=Array.from({length:64},(_,i)=>i%8<=Math.floor(i/8)?1:0);return {kind:'nonogram',prompt:'Reconstituez la mémoire à partir des groupes de cases actives.',target,rows:Array.from({length:8},(_,y)=>clues(target.slice(y*8,y*8+8))),cols:Array.from({length:8},(_,x)=>clues(target.filter((_,i)=>i%8===x)))} }
function lightToggle(a,i){a[i]^=1;for(let d=0;d<4;d++){let j=nb(i,d,5);if(j>=0)a[j]^=1}}
function lightSolve(a){let best=null;for(let k=0;k<32;k++){let b=[...a],p=Array(25).fill(0);for(let i=0;i<5;i++)if(k>>i&1){p[i]=1;lightToggle(b,i)}for(let i=5;i<25;i++)if(b[i-5]){p[i]=1;lightToggle(b,i)}if(b.every(x=>!x)&&(!best||p.reduce((s,x)=>s+x)<best.reduce((s,x)=>s+x)))best=p}return best||Array(25).fill(0)}
function lightsMake(){let initial=Array(25).fill(0);do{shuffle([...Array(25).keys()]).slice(0,10).forEach(i=>lightToggle(initial,i))}while(initial.every(x=>!x));return {kind:'lights',prompt:'Éteignez les 25 verrous. Une pression inverse le verrou et ses voisins orthogonaux.',initial}}
const solvedTaquin=()=>Array.from({length:16},(_,i)=>(i+1)%16);
function taquinMake(){let initial=solvedTaquin(),history=[],z=15,prev=-1;for(let k=0;k<55;k++){let choices=[0,1,2,3].map(d=>nb(z,d,4)).filter(i=>i>=0&&i!==prev);let j=choices[rnd(0,choices.length-1)];history.push(initial[j]);[initial[z],initial[j]]=[initial[j],initial[z]];prev=z;z=j}return {kind:'taquin',prompt:'Reconstituez les fragments de 1 à 15, ligne par ligne, avec la case vide en bas à droite. Seuls les fragments voisins de la case vide peuvent être déplacés.',initial,history}}
function taquinUndo(g){return [...g.history].reverse()}
function initUI(v){let g={hint:0,log:[],attempts:0,selected:[],path:[0],vals:v.min?[...v.min]:[],combat:null,cells:v.initial?[...v.initial]:v.kind==='nonogram'?Array(64).fill(0):[],mode:1,rotations:0,pieces:v.pieces?JSON.parse(JSON.stringify(v.pieces)):[],placed:{},active:0,history:v.history?[...v.history]:[]};if(v.kind==='packing')preparePackingState(v,g);return g}
function miniHTML(v,g){let grid=(n,a,f)=>`<div class="grid v6grid" style="--cols:${n}">${a.map(f).join('')}</div>`,btn=(i,s,cls='',disabled=false)=>`<button ${disabled?'disabled':''} class="${cls}" onclick="miniClick(${i})">${s}</button>`,validate='<button class="wide" onclick="miniValidate()">Valider</button>';if(v.kind==='logic')return `<p>${g.lockUntil>Date.now()?'Terminal verrouillé pendant 15 secondes. ':''}Essais restants : ${g.lockUntil>Date.now()?0:g.lockUntil?3:Math.max(0,3-g.attempts)}</p><div class="stack">${claims.map((s,i)=>`<button class="${g.selected.includes(i)?'selected':''}" onclick="miniClick(${i})">${String.fromCharCode(65+i)} · ${s}</button>`).join('')}</div>${validate}`;if(v.kind==='circuit')return circuitHTML(v,g);if(v.kind==='packing')return packingHTML(v,g);if(v.kind==='nonogram')return `<div class="row"><button class="${g.mode===1?'selected':''}" onclick="nonoMode(1)">■ Activer</button><button class="${g.mode===-1?'selected':''}" onclick="nonoMode(-1)">× Vide</button></div><div class="nono" style="--cols:9"><span></span>${v.cols.map(c=>`<span class="nono-col">${c.join('<br>')}</span>`).join('')}${v.rows.map((r,y)=>`<span>${r.join(' ')}</span>${Array.from({length:8},(_,x)=>{let i=y*8+x;return btn(i,g.cells[i]===1?'■':g.cells[i]===-1?'×':'·',g.cells[i]===1?'selected':'')}).join('')}`).join('')}</div>${validate}`;if(v.kind==='lights')return grid(5,g.cells,(x,i)=>btn(i,x?'●':'○',x?'selected':''))+validate;if(v.kind==='taquin')return grid(4,g.cells,(x,i)=>btn(i,x||'','',!x))+validate;return ''}
function piecePreview(p){let w=Math.max(...p.map(c=>c[0]))+1,h=Math.max(...p.map(c=>c[1]))+1;return Array.from({length:h},(_,y)=>Array.from({length:w},(_,x)=>p.some(c=>c[0]===x&&c[1]===y)?'■':'·').join('')).join('<br>')}
function packingBoard(g){let a=Array(36).fill(-1);for(let [k,i] of Object.entries(g.placed)){for(let [x,y] of g.pieces[k])a[(Math.floor(i/6)+y)*6+i%6+x]=Number(k)}return a}
function packSelect(i){if(!Number.isInteger(i)||!gameUi.pieces[i]||packLocked(variant,i))return;gameUi.active=i;puzzle()}function packRemove(){if(!gameUi.pieces[gameUi.active]||packLocked(variant,gameUi.active))return;delete gameUi.placed[gameUi.active];puzzle()}function packRotate(){let g=gameUi;if(!g.pieces[g.active]||packLocked(variant,g.active))return;delete g.placed[g.active];g.pieces[g.active]=normalizeShape(g.pieces[g.active].map(([x,y])=>[-y,x]));puzzle()}function nonoMode(m){gameUi.mode=m;puzzle()}
function miniClick(i){let v=variant,g=gameUi;if(v.kind==='logic'){if(g.lockUntil>Date.now())return toast('Terminal temporairement verrouillé.');if(g.lockUntil){g.attempts=0;g.lockUntil=0}if(g.selected.includes(i))g.selected=g.selected.filter(x=>x!==i);else if(g.selected.length<3)g.selected.push(i)}else if(v.kind==='circuit'){if(!Number.isInteger(i)||i<0||i>=49||!g.cells[i]||i===v.source||v.ends.includes(i))return;if(g.rotations>=v.limit)return toast('Limite atteinte : rechargez le circuit.');g.cells[i]=rot(g.cells[i]);g.rotations++}else if(v.kind==='packing'){if(!Number.isInteger(i)||i<0||i>=36||!g.pieces[g.active]||packLocked(v,g.active))return;let old=g.placed[g.active];delete g.placed[g.active];let board=packingBoard(g),p=g.pieces[g.active];if(p.some(([x,y])=>i%6+x>=6||Math.floor(i/6)+y>=6||board[(Math.floor(i/6)+y)*6+i%6+x]>=0)){if(old!==undefined)g.placed[g.active]=old;return toast('Ce lot ne tient pas à cet emplacement.')}g.placed[g.active]=i}else if(v.kind==='nonogram')g.cells[i]=g.cells[i]===g.mode?0:g.mode;else if(v.kind==='lights')lightToggle(g.cells,i);else if(v.kind==='taquin'){let z=g.cells.indexOf(0);if(!adjacent(z,i,4))return;let tile=g.cells[i];if(g.history.at(-1)===tile)g.history.pop();else g.history.push(tile);[g.cells[z],g.cells[i]]=[g.cells[i],g.cells[z]]}puzzle()}
function miniValidate(){let v=variant,g=gameUi,ok=false;if(v.kind==='logic'){if(g.lockUntil>Date.now())return toast('Terminal temporairement verrouillé.');if(g.lockUntil){g.attempts=0;g.lockUntil=0}if(g.selected.length!==3)return toast('Sélectionnez trois témoignages.');ok=[1,2,3].every(i=>g.selected.includes(i));if(!ok){g.attempts++;if(g.attempts>=3){g.lockUntil=Date.now()+15000;g.selected=[];savePuzzle();puzzle();return bad('Terminal verrouillé pendant 15 secondes.')}}}else if(v.kind==='circuit'){const t=circuitTrace(v,g.cells);ok=!t.open&&t.receivers===v.ends.length;if(!ok){savePuzzle();return bad(`Récepteurs : ${t.receivers}/${v.ends.length} · Fuites : ${t.leaks}. Alimentez tous les récepteurs et fermez les extrémités orange.`)}}else if(v.kind==='packing')ok=packingBoard(g).every(x=>x>=0)&&Object.keys(g.placed).length===g.pieces.length;else if(v.kind==='nonogram')ok=g.cells.every((x,i)=>Number(x===1)===v.target[i]);else if(v.kind==='lights')ok=g.cells.every(x=>!x);else if(v.kind==='taquin')ok=g.cells.every((x,i)=>x===solvedTaquin()[i]);if(ok)return success();savePuzzle();bad('Configuration incorrecte. Réexaminez les contraintes.')}

function infiltrationMake(){let n=8,path;for(let t=0;t<200;t++){let p=[0];while(p.length<27&&p.at(-1)!==63){let options=[0,1,2,3].map(d=>nb(p.at(-1),d,n)).filter(i=>i>=0&&!p.includes(i));if(!options.length)break;p.push(options[rnd(0,options.length-1)])}if(p.at(-1)===63&&p.length>=19){path=p;break}}if(!path)path=[0,1,2,3,4,5,6,7,15,14,13,12,11,10,9,8,16,24,32,40,48,56,57,58,59,60,61,62,63];let relays=shuffle(path.slice(1,-1)).slice(0,5).sort((a,b)=>path.indexOf(a)-path.indexOf(b)),blocked=shuffle([...Array(64).keys()].filter(i=>!path.includes(i))).slice(0,22);return {kind:'path',prompt:'Infiltration : traversez les cinq relais dans l’ordre sans déclencher la surveillance.',n,relays,blocked,solutionPath:path,maxMoves:path.length+2}}
Object.assign(v6Hints,{
witness:['Commencez par D. Supposez qu’il soit vrai et examinez les conséquences.','Si D est vrai, B et E mentent. E faux implique F faux. B faux et D vrai impliquent C faux : quatre menteurs, contradiction.','B, C et D mentent.'],
network:['Tous les composants ne sont pas nécessaires au fonctionnement du circuit.','Partez des trois récepteurs et remontez vers la source. Vérifiez chaque connexion.'],
factory:['Commencez par les lots les plus encombrants. Gardez les pièces simples pour la fin.','Placez en priorité les pièces irrégulières dans les angles. Évitez les espaces isolés.'],
backup:['Commencez par les lignes ou colonnes dont les nombres occupent presque tout l’espace.','Imaginez chaque groupe aux deux extrémités possibles : les cases communes sont actives.'],
contain:['Un verrou désactivé peut être réactivé par une action sur un verrou voisin.','Procédez ligne par ligne. Pour désactiver un verrou encore actif, appuyez immédiatement en dessous.'],
rescue:['Ne cherchez pas à placer tous les fragments simultanément. Progressez méthodiquement.','Reconstituez les deux premières lignes, puis les deux premières colonnes de la partie restante.'],
});
const hint62Base=showHint;showHint=function(n){if(n>(S.hintLevels?.[currentPuzzle]||0))return;let v=variant,g=gameUi;if(v.kind==='packing'){preparePackingState(v,g);puzzle();return pop('Indice '+n,packingHintHTML(v,g,n))}if(n!==3||!V6mini.includes(v.kind))return hint62Base(n);if(v.kind==='logic')return pop('Indice 3','B, C et D mentent.');if(v.kind==='circuit')return pop('Indice 3',circuitBoard(v,v.target,true));if(v.kind==='nonogram')return pop('Indice 3',solutionGrid(v.target,8));if(v.kind==='lights')return pop('Indice 3','Appuyez sur chaque case marquée ×.'+solutionGrid(lightSolve(g.cells),5,x=>x?'×':'·'));if(v.kind==='taquin')return pop('Indice 3','Déplacez les fragments dans cet ordre : '+esc(taquinUndo(g).join(' → ')))};

showTitle();
