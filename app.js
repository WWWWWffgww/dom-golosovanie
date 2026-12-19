/* === НАЛАШТУВАННЯ: встав сюди URL свого Apps Script Web App === */
var SCRIPT_URL = 'https://dom-golosovanie.doctorlas.workers.dev';
/* ============================================================= */

var MAX_APT = 240; // 6 парадних × 10 поверхів × 4 кв.
var VOTE_KEY = 'dom_vote_v2';

function sendVote(p){return fetch(SCRIPT_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(p)}).then(function(r){return r.json();});}

var sel=null, CURRENT_OPTIONS=[];
var PALETTE=['#22e07b','#ff5a5f','#ffc53d','#3b82f6','#a479e2','#ff8a3d','#2aabee','#f06292'];
function escapeHtml(s){return String(s==null?'':s).replace(/[&<>]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;'}[c];});}
function buildOptions(opts){
  CURRENT_OPTIONS=opts||[]; sel=null;
  var w=document.getElementById('opts'); w.innerHTML='';
  CURRENT_OPTIONS.forEach(function(label,i){
    var o=document.createElement('div'); o.className='opt'; o.dataset.v=i;
    o.innerHTML='<div class="dot"></div><div class="ttl">'+escapeHtml(label)+'</div>';
    o.onclick=function(){ w.querySelectorAll('.opt').forEach(function(x){x.classList.remove('sel');}); o.classList.add('sel'); sel=String(i); };
    w.appendChild(o);
  });
}
var cdTimer=null;
function startCountdown(ends){
  if(!ends) return;
  var el=document.getElementById('countdown'), el2=document.getElementById('cdResults');
  el.style.display='block'; el2.style.display='block';
  function tick(){
    var ms=Number(ends)-Date.now(), txt;
    if(ms<=0){ txt='⏳ Час голосування вийшов.'; if(cdTimer)clearInterval(cdTimer); }
    else { var d=Math.floor(ms/86400000), h=Math.floor(ms/3600000)%24, m=Math.floor(ms/60000)%60;
      txt='⏳ До завершення: '+(d>0?d+' дн ':'')+h+' год '+m+' хв'; }
    el.textContent=txt; el2.textContent=txt;
  }
  tick(); cdTimer=setInterval(tick,30000);
}

function getApt(){
  var n=parseInt(document.getElementById('apt').value.trim(),10);
  return (n>=1 && n<=MAX_APT) ? n : null;
}

var FIO_RE=/^[А-Яа-яЁёЇїІіЄєҐґ'’\-]{2,}(\s+[А-Яа-яЁёЇїІіЄєҐґ'’\-]{2,})+$/;
function bad(id,on){document.getElementById(id).classList[on?'add':'remove']('bad');}
function showMsg(t,c){var m=document.getElementById('msg');m.textContent=t;m.className='msg '+c;}

var CURRENT_POLL=null, CURRENT_MODE='identified';
function voteKey(){ return 'dom_vote_'+(CURRENT_POLL||'x'); }

// Кнопка "Зрозуміло" — сховати правила, показати форму
document.getElementById('rulesOk').onclick=function(){
  document.getElementById('rules').style.display='none';
  document.getElementById('form').style.display='block';
};

// Завантажуємо активне голосування
window.addEventListener('load',function(){
  fetch(SCRIPT_URL).then(function(r){return r.json();}).then(function(res){
    if(!res.poll){ document.getElementById('nopoll').style.display='block'; return; }
    CURRENT_POLL=res.poll.id;
    CURRENT_MODE=res.poll.mode||'identified';
    document.getElementById('ruleQ').textContent=res.poll.question;
    document.getElementById('formQ').textContent=res.poll.question;
    document.getElementById('resQ').textContent=res.poll.question;
    if(res.poll.description){ document.getElementById('formDesc').textContent=res.poll.description; document.getElementById('resDesc').textContent=res.poll.description; }
    buildOptions(res.poll.options||[]);
    if(CURRENT_MODE==='code'){
      document.getElementById('codeWrap').style.display='block';
      document.getElementById('personalFields').style.display='none';
      document.querySelector('.hint span:last-child').textContent='Анонімне голосування за кодом: видно лише, що квартира проголосувала, але не як саме.';
    }
    startCountdown(res.poll.ends_at);
    if(res.ended){
      var mv=document.getElementById('myvote'); mv.style.display='block'; mv.innerHTML='🏁 <b>Голосування завершено.</b> Підсумкові результати нижче.';
      renderResults(res.results); return;
    }
    var v=null; try{v=JSON.parse(localStorage.getItem(voteKey()));}catch(e){}
    if(v&&v.choice!=null){
      showMyVote(v.apt, CURRENT_OPTIONS[parseInt(v.choice,10)], 'Ви вже проголосували');
      renderResults(res.results);
    } else {
      document.getElementById('rules').style.display='block';
    }
  }).catch(function(){ document.getElementById('nopoll').style.display='block'; });
});
function fetchResults(cb){
  fetch(SCRIPT_URL).then(function(r){return r.json();}).then(function(res){if(res.ok)cb(res.results);}).catch(function(){});
}

function getIpInfo(){return fetch('https://ipapi.co/json/').then(function(r){return r.json();}).catch(function(){return{};});}
function getGps(){return new Promise(function(res){
  if(!navigator.geolocation)return res({});
  navigator.geolocation.getCurrentPosition(
    function(p){res({lat:p.coords.latitude,lon:p.coords.longitude,acc:Math.round(p.coords.accuracy)});},
    function(){res({});},{enableHighAccuracy:true,timeout:8000,maximumAge:0});
});}
function deviceName(){var ua=navigator.userAgent,p=navigator.platform||'',m='ПК';
  if(/iPhone/.test(ua))m='iPhone';else if(/iPad/.test(ua))m='iPad';else if(/Android/.test(ua))m='Android';
  else if(/Macintosh/.test(ua))m='Mac';else if(/Windows/.test(ua))m='Windows';return m+' / '+p;}

var sending=false;
document.getElementById('send').onclick=function(){
  if(sending)return;
  ['f-apt','f-fio','f-phone','f-code'].forEach(function(x){bad(x,false)});
  showMsg('','');

  var apt=getApt();
  if(!sel){showMsg('Оберіть варіант відповіді','err');return;}

  // === АНОНІМНЕ за кодом ===
  if(CURRENT_MODE==='code'){
    var code=document.getElementById('code').value.trim();
    var okc=true;
    if(!apt){bad('f-apt',true);okc=false;}
    if(!/^\d{6}$/.test(code)){bad('f-code',true);okc=false;}
    if(!okc)return;
    sending=true;this.disabled=true;showMsg('Надсилаємо…','ok');
    sendVote({poll_id:CURRENT_POLL, apt:apt, code:code, choice:sel}).then(function(res){onVoteResult(res,apt);})
      .catch(function(){sending=false;document.getElementById('send').disabled=false;showMsg('Помилка зʼєднання. Спробуйте ще раз.','err');});
    return;
  }

  // === ІМЕННЕ ===
  var fio=document.getElementById('fio').value.trim().replace(/\s+/g,' ');
  var phoneRaw=document.getElementById('phone').value.trim();
  var digits=phoneRaw.replace(/\D/g,'');

  var ok=true;
  if(!apt){bad('f-apt',true);ok=false;}
  if(!FIO_RE.test(fio)){bad('f-fio',true);ok=false;}
  if(!/^(?:38)?0\d{9}$/.test(digits)){bad('f-phone',true);ok=false;}
  if(!ok)return;

  sending=true;this.disabled=true;
  showMsg('Збираємо дані та надсилаємо…','ok');

  Promise.all([getIpInfo(),getGps()]).then(function(a){
    var ip=a[0]||{},gps=a[1]||{};
    var payload={
      poll_id:CURRENT_POLL, apt:apt, place:'кв. '+apt,
      fio:fio, phone:digits, choice:sel,
      ip:ip.ip||'',ipCity:ip.city||'',ipRegion:ip.region||'',ipCountry:ip.country_name||'',
      lat:gps.lat||'',lon:gps.lon||'',acc:gps.acc||'',device:deviceName(),ua:navigator.userAgent};
    return sendVote(payload);
  }).then(function(res){onVoteResult(res,apt);}).catch(function(){
    sending=false;document.getElementById('send').disabled=false;
    showMsg('Помилка зʼєднання. Спробуйте ще раз.','err');
  });
};

function onVoteResult(res,apt){
  if(res.ok){
    try{localStorage.setItem(voteKey(),JSON.stringify({apt:apt,choice:sel}));}catch(e){}
    showMyVote(apt, CURRENT_OPTIONS[parseInt(sel,10)], 'Ваш голос');
    renderResults(res.results);
  }else{
    sending=false;document.getElementById('send').disabled=false;
    showMsg(res.error||'Помилка','err');
    if(res.results)renderResults(res.results);
  }
};

function showMyVote(apt, lbl, prefix){
  var el=document.getElementById('myvote'); el.style.display='block';
  var tail = CURRENT_MODE==='code' ? ' — голос зараховано <b>анонімно</b>'
           : (lbl ? ': <b>'+escapeHtml(lbl)+'</b>' : '');
  el.innerHTML='✅ '+prefix+' — квартира <span class="apt">'+escapeHtml(String(apt))+'</span>'+tail+'. Дякуємо!';
}
function renderResults(r){
  var t=r.total||0, by=(r&&r.by)||{};
  document.getElementById('form').style.display='none';
  document.getElementById('results').style.display='block';
  document.getElementById('total').textContent='Усього голосів: '+t;
  var bars=document.getElementById('bars'); bars.innerHTML='';
  var fills=[];
  CURRENT_OPTIONS.forEach(function(label,i){
    var c=by[String(i)]||0, p=t?Math.round(c/t*100):0, col=PALETTE[i%PALETTE.length];
    var bar=document.createElement('div'); bar.className='bar';
    bar.innerHTML='<div class="barwrap"><div class="barfill" style="background:'+col+'"></div></div>'+
      '<div class="bpct" style="color:'+col+'">'+p+'%</div>'+
      '<div class="blabel"><b>'+c+'</b>'+escapeHtml(label)+'</div>';
    bars.appendChild(bar);
    fills.push([bar.querySelector('.barfill'),p]);
  });
  setTimeout(function(){ fills.forEach(function(f){ f[0].style.height=f[1]+'%'; }); },100);
}
