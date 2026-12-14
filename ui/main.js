'use strict';
const api=window.elinVoice,grid=document.getElementById('voices'),audio=document.getElementById('preview');
const cards=new Map();let playing=null;
function notice(message){const box=document.getElementById('notice');box.textContent=message;box.hidden=!message;}
function renderPlayback(){
  for(const [id,card]of cards){const active=id===playing;card.classList.toggle('playing',active);card.querySelector('.play-icon').textContent=active?'Ⅱ':'▷';card.querySelector('.preview-label').textContent=active?'Stop':'Preview';card.querySelector('.preview-button').setAttribute('aria-label',(active?'Stop preview for ':'Preview ')+card.querySelector('.voice-label').textContent);}
}
function stop(){audio.pause();playing=null;renderPlayback();}
async function preview(id){
  if(!cards.has(id)||!/^voice-\d{2}$/.test(id))return;
  if(playing===id){stop();return;}
  stop();notice('');audio.src='audio/'+id+'.ogg';playing=id;renderPlayback();
  try{await audio.play();}catch(error){if(playing===id){stop();notice('This preview could not be played. Please try again.');}}
}
function cardFor(voice){
  if(cards.has(voice.id))return cards.get(voice.id);
  const card=document.getElementById('voice-template').content.firstElementChild.cloneNode(true);
  card.dataset.voice=voice.id;card.querySelector('.voice-number').textContent=voice.id.slice(-2);
  card.querySelector('.voice-label').textContent=voice.label;
  card.querySelector('.voice-description').textContent=voice.id==='voice-05'?'Original game voice':'Elin character voice';
  card.querySelector('.select-voice').setAttribute('aria-label','Select '+voice.label);
  card.querySelector('.select-voice').addEventListener('click',()=>{notice('');api.send('select',{id:voice.id});});
  card.querySelector('.preview-button').addEventListener('click',()=>preview(voice.id));
  cards.set(voice.id,card);grid.append(card);return card;
}
function render(value){
  document.getElementById('version').textContent='Version '+value.version+' · CEM';
  document.getElementById('active-label').textContent=value.activeLabel||'Not verified';
  document.getElementById('selected-label').textContent=value.selectedLabel||'Choose a voice';
  document.getElementById('next-description').textContent=value.verified===false?'Voice files not verified':value.pending?'Saved · waiting for next launch':'Your selected voice is ready';
  const badge=document.getElementById('status');badge.className='status'+(value.verified===false?' connecting':value.pending?' pending':'');badge.textContent=value.verified===false?'NOT VERIFIED':value.pending?'RESTART TO APPLY':'UP TO DATE';
  document.getElementById('footer-text').lastChild.textContent=value.verified===false?'Close TERA and restart Toolbox after launcher updates.':value.pending?'Selection saved. Relaunch TERA when you are ready.':'All changes are saved automatically.';
  for(const voice of value.voices){
    const card=cardFor(voice),selected=voice.id===value.selected,active=voice.id===value.active;
    card.classList.toggle('selected',selected);card.classList.toggle('active',active);
    card.querySelector('.select-voice').setAttribute('aria-pressed',String(selected));
    card.querySelector('.card-state').textContent=selected&&active?'ACTIVE · SELECTED':selected?'SELECTED':active?'ACTIVE':voice.id==='voice-05'?'ORIGINAL':'AVAILABLE';
  }
  grid.setAttribute('aria-busy','false');renderPlayback();
}
api.listen((type,value)=>{if(type==='state')render(value);if(type==='notice')notice(value);});
document.getElementById('minimize').addEventListener('click',()=>api.send('minimize'));
for(const id of ['close','done'])document.getElementById(id).addEventListener('click',()=>{stop();api.send('close');});
document.addEventListener('keydown',event=>{if(event.key==='Escape'){stop();api.send('close');}});
window.addEventListener('beforeunload',stop);audio.addEventListener('ended',()=>{playing=null;renderPlayback();});
api.send('init');
