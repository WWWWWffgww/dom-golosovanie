/* === НАЛАШТУВАННЯ: той самий URL, що в index.html === */
var SCRIPT_URL = 'https://dom-golosovanie.doctorlas.workers.dev';
/* =================================================== */

var TOK_KEY='dom_admin_tok', L={yes:'Так',no:'Ні',abstain:'Утримався'};
var DATA=null;

/* ---------- API (звернення до сервера) ---------- */
function api(action,payload){
  payload=payload||{}; payload.action=action;
  return fetch(SCRIPT_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(payload)})
    .then(function(r){return r.json();}).catch(function(){return{ok:false,error:'Помилка зʼєднання'};});
}

/* ---------- навігація екранами ---------- */
var SCR=['scrSetup','scrLogin','scrRegister','scrRec1','scrRec2','panel'];
function show(id){SCR.forEach(function(s){document.getElementById(s).classList.toggle('hide',s!==id);});}
function setMsg(id,t,c){var m=document.getElementById(id);m.textContent=t;m.className='msg '+(c||'');}
try{localStorage.removeItem(TOK_KEY);}catch(e){} /* прибрати токен, збережений раніше назавжди */
function token(){return sessionStorage.getItem(TOK_KEY)||'';}
function setToken(t){if(t)sessionStorage.setItem(TOK_KEY,t);else sessionStorage.removeItem(TOK_KEY);}

window.addEventListener('load',function(){
  if(token()){ loadPanel(); }
  else route();
});
function route(){
  api('admin_status').then(function(r){ show(r.exists?'scrLogin':'scrSetup'); });
}

/* ---------- перше налаштування ---------- */
document.getElementById('suGo').onclick=function(){
  var k=document.getElementById('suKey').value, e=document.getElementById('suEmail').value,
      p=document.getElementById('suPw').value, p2=document.getElementById('suPw2').value;
  if(p!==p2){setMsg('suMsg','Паролі не співпадають','err');return;}
  this.disabled=true;
  api('admin_setup',{setupKey:k,email:e,password:p}).then(function(r){
    document.getElementById('suGo').disabled=false;
    if(r.ok){setToken(r.token);loadPanel();}else setMsg('suMsg',r.error,'err');
  });
};

/* ---------- вхід ---------- */
document.getElementById('liGo').onclick=function(){
  this.disabled=true;
  api('admin_login',{email:document.getElementById('liEmail').value,password:document.getElementById('liPw').value}).then(function(r){
    document.getElementById('liGo').disabled=false;
    if(r.ok){setToken(r.token);loadPanel();}else setMsg('liMsg',r.error,'err');
  });
};
document.getElementById('liPw').addEventListener('keydown',function(e){if(e.key==='Enter')document.getElementById('liGo').click();});
document.getElementById('toRegister').onclick=function(){setMsg('rgMsg','','');show('scrRegister');};
document.getElementById('toRecover').onclick=function(){setMsg('rc1Msg','','');show('scrRec1');};

/* ---------- реєстрація ---------- */
document.getElementById('rgGo').onclick=function(){
  var p=document.getElementById('rgPw').value,p2=document.getElementById('rgPw2').value;
  if(p!==p2){setMsg('rgMsg','Паролі не співпадають','err');return;}
  this.disabled=true;
  api('admin_register',{email:document.getElementById('rgEmail').value,password:p}).then(function(r){
    document.getElementById('rgGo').disabled=false;
    if(r.ok)setMsg('rgMsg','Готово! Акаунт очікує підтвердження головним адміністратором.','ok');
    else setMsg('rgMsg',r.error,'err');
  });
};
document.getElementById('rgBack').onclick=function(){show('scrLogin');};

/* ---------- відновлення ---------- */
document.getElementById('rc1Go').onclick=function(){
  var e=document.getElementById('rc1Email').value;
  this.disabled=true;
  api('admin_recover_request',{email:e}).then(function(r){
    document.getElementById('rc1Go').disabled=false;
    document.getElementById('rc2Code').dataset.email=e;
    setMsg('rc1Msg','Якщо email існує — код надіслано на пошту.','ok');
    setTimeout(function(){show('scrRec2');},900);
  });
};
document.getElementById('rc2Go').onclick=function(){
  this.disabled=true;
  api('admin_recover_confirm',{email:document.getElementById('rc2Code').dataset.email,code:document.getElementById('rc2Code').value,password:document.getElementById('rc2Pw').value}).then(function(r){
    document.getElementById('rc2Go').disabled=false;
    if(r.ok){
      if(r.token){setToken(r.token);loadPanel();}
      else setMsg('rc2Msg','Пароль змінено. Акаунт ще очікує підтвердження — увійдіть пізніше.','ok');
    } else setMsg('rc2Msg',r.error,'err');
  });
};
document.getElementById('rc1Back').onclick=function(){show('scrLogin');};
document.getElementById('rc2Back').onclick=function(){show('scrLogin');};

/* ---------- панель ---------- */
document.getElementById('logout').onclick=function(){setToken('');DATA=null;route();};
document.getElementById('refresh').onclick=function(){ if(DATA&&DATA.poll) selectPoll(DATA.poll.id); else loadPanel(); };

function showListView(){ document.getElementById('listView').style.display='block'; document.getElementById('pollView').style.display='none'; window.scrollTo(0,0); }
function showPollView(){ document.getElementById('listView').style.display='none'; document.getElementById('pollView').style.display='block'; window.scrollTo(0,0); }
document.getElementById('backToList').onclick=function(){ showListView(); loadPolls(); };
function loadPanel(){
  api('admin_polls',{token:token()}).then(function(r){
    if(!r.ok){ setToken(''); route(); return; }
    show('panel'); showListView(); renderPolls(r.polls); loadAdmins(); loadApartments(); loadTgSettings();
  });
}
function loadPolls(){ api('admin_polls',{token:token()}).then(function(r){ if(r.ok) renderPolls(r.polls); }); }
function clearStats(){ document.getElementById('stat').innerHTML=''; document.querySelector('#tbl tbody').innerHTML=''; }

function renderPolls(polls){
  var tb=document.querySelector('#pollsTbl tbody'); tb.innerHTML='';
  if(!polls.length){ tb.innerHTML='<tr><td style="color:var(--mut)">Голосувань ще немає. Натисніть «Нове голосування».</td></tr>'; return; }
  polls.forEach(function(p){
    var st=p.status==='active'?'<span class="st st-active">Активне</span>':'<span class="st" style="background:rgba(255,255,255,.08);color:var(--mut)">Закрите</span>';
    var md=p.mode==='code'?' <span class="st" style="background:rgba(123,45,255,.18);color:#c4b5fd">🕵️ Анонімне</span>':' <span class="st" style="background:rgba(255,255,255,.06);color:var(--mut)">👤 Іменне</span>';
    st+=md;
    var act='<button class="tiny" data-sel="'+esc(p.id)+'">Результати</button> ';
    if(!p.published) act+='<button class="iconbtn" data-edit="'+esc(p.id)+'" title="Редагувати">'+IC_EDIT+'</button> ';
    if(p.status==='active') act+='<button class="tiny ban" data-close="'+esc(p.id)+'">Закрити</button>';
    else if(!p.published) act+='<button class="tiny ok2" data-act="'+esc(p.id)+'">Активувати</button>';
    var tr=document.createElement('tr');
    tr.innerHTML='<td data-label="Питання">'+esc(p.question)+'</td><td data-label="Статус">'+st+'</td><td data-label="Голосів">'+esc(p.total)+'</td><td data-label="Дії" class="wfull"><span class="tacts nowrapacts">'+act+'</span></td>';
    tb.appendChild(tr);
  });
  tb.querySelectorAll('button[data-sel]').forEach(function(b){ b.onclick=function(){selectPoll(+b.dataset.sel);}; });
  tb.querySelectorAll('button[data-close]').forEach(function(b){ b.onclick=function(){setPollStatus(+b.dataset.close,'closed');}; });
  tb.querySelectorAll('button[data-act]').forEach(function(b){ b.onclick=function(){setPollStatus(+b.dataset.act,'active');}; });
  tb.querySelectorAll('button[data-edit]').forEach(function(b){ b.onclick=function(){editPoll(+b.dataset.edit);}; });
}
function selectPoll(id){
  api('admin_poll_data',{token:token(),poll_id:id}).then(function(r){
    if(!r.ok){ alert(r.error||'Помилка'); return; }
    DATA={poll:r.poll, results:r.results, rows:r.rows, question:r.poll.question, me:r.me};
    document.getElementById('qtitle').textContent='Результати: '+r.poll.question;
    if(r.me&&r.me.email) document.getElementById('meBox').textContent='Ви: '+r.me.email;
    renderVotes(r); showPollView();
  });
}
function setPollStatus(id,status){
  api('admin_set_status',{token:token(),poll_id:id,status:status}).then(function(r){
    if(!r.ok){alert(r.error||'Помилка');return;}
    loadPolls();
  });
}

/* створення / редагування голосування */
var NEW_MODE='identified', EDIT_ID=null;
function setNewMode(m){ NEW_MODE=m; document.querySelectorAll('#modePick .modebtn').forEach(function(x){x.className='modebtn alt';}); var sel=document.querySelector('#modePick .modebtn[data-m="'+m+'"]'); if(sel)sel.className='modebtn';
  document.getElementById('modeHint').textContent = m==='code'
    ? 'Анонімне: видно лише ЯКІ квартири проголосували, але НЕ як саме. Голосують за номером квартири + код.'
    : 'Іменне: видно хто і як проголосував (ПІБ, телефон).'; }
function resetPollForm(){ EDIT_ID=null;
  document.getElementById('newPollQ').value=''; document.getElementById('newPollDesc').value='';
  document.getElementById('newPollOpts').value='Так\nНі\nУтримався'; document.getElementById('newPollDur').value='7';
  document.getElementById('newPollOpts').disabled=false; document.querySelectorAll('#modePick .modebtn').forEach(function(b){b.disabled=false;});
  setNewMode('identified'); setMsg('pollMsg','','');
  document.getElementById('createPollBtn').textContent='Створити (зробити активним)';
  document.getElementById('newPollFormTitle') && (document.getElementById('newPollFormTitle').textContent='');
}
document.getElementById('newPollBtn').onclick=function(){ var f=document.getElementById('newPollForm'); var open=f.style.display!=='none'; if(open){f.style.display='none';return;} resetPollForm(); f.style.display='block'; };
document.getElementById('cancelPollBtn').onclick=function(){ document.getElementById('newPollForm').style.display='none'; resetPollForm(); };
document.querySelectorAll('#modePick .modebtn').forEach(function(b){ b.onclick=function(){ if(!b.disabled) setNewMode(b.dataset.m); }; });
document.querySelectorAll('#optPreset button').forEach(function(b){
  b.onclick=function(){ if(!document.getElementById('newPollOpts').disabled) document.getElementById('newPollOpts').value=b.dataset.opts.split('|').join('\n'); };
});
function editPoll(id){
  api('admin_poll_data',{token:token(),poll_id:id}).then(function(r){
    if(!r.ok){ alert(r.error||'Помилка'); return; }
    EDIT_ID=id;
    document.getElementById('newPollQ').value=r.poll.question||'';
    document.getElementById('newPollDesc').value=r.poll.description||'';
    document.getElementById('newPollOpts').value=(r.poll.options||[]).join('\n');
    document.getElementById('newPollDur').value='-1'; // не змінювати термін
    setNewMode(r.poll.mode||'identified');
    var hasVotes=(r.results&&r.results.total)>0;
    document.getElementById('newPollOpts').disabled=hasVotes;
    document.querySelectorAll('#modePick .modebtn').forEach(function(b){b.disabled=hasVotes;});
    setMsg('pollMsg', hasVotes ? '⚠️ Вже є голоси — варіанти та режим змінити не можна, лише заголовок/опис/термін.' : '', hasVotes?'info':'');
    document.getElementById('createPollBtn').textContent='Зберегти зміни';
    document.getElementById('newPollForm').style.display='block';
    document.getElementById('newPollForm').scrollIntoView();
  });
}
document.getElementById('createPollBtn').onclick=function(){
  var q=document.getElementById('newPollQ').value.trim();
  var desc=document.getElementById('newPollDesc').value.trim();
  var opts=document.getElementById('newPollOpts').value.split('\n').map(function(s){return s.trim();}).filter(Boolean);
  var durv=document.getElementById('newPollDur').value;
  if(q.length<5){ setMsg('pollMsg','Введіть заголовок (мін. 5 символів)','err'); return; }
  if(opts.length<2){ setMsg('pollMsg','Потрібно щонайменше 2 варіанти відповіді','err'); return; }
  var b=this; b.disabled=true;
  if(EDIT_ID){
    var dur = durv==='-1' ? -1 : (parseInt(durv,10)||0);
    api('admin_update_poll',{token:token(),poll_id:EDIT_ID,question:q,description:desc,options:opts,durationDays:dur,mode:NEW_MODE}).then(function(r){
      b.disabled=false;
      if(!r.ok){ setMsg('pollMsg',r.error||'Помилка','err'); return; }
      var pid=EDIT_ID; document.getElementById('newPollForm').style.display='none'; resetPollForm();
      loadPolls(); selectPoll(pid);
    });
  } else {
    var dur2=parseInt(durv,10)||0;
    api('admin_create_poll',{token:token(),question:q,description:desc,options:opts,durationDays:dur2,mode:NEW_MODE}).then(function(r){
      b.disabled=false;
      if(!r.ok){ setMsg('pollMsg',r.error||'Помилка','err'); return; }
      document.getElementById('newPollForm').style.display='none'; resetPollForm();
      loadPolls(); selectPoll(r.id);
    });
  }
};
var PAL=['#22e07b','#ff5a5f','#ffc53d','#3b82f6','#a479e2','#ff8a3d','#2aabee','#f06292'];
function optLabel(opts,c){ var i=parseInt(c,10); return (opts&&opts[i]!=null)?opts[i]:c; }
function renderStat(opts,t){
  var s=document.getElementById('stat'); s.innerHTML='';
  (opts||[]).forEach(function(o,i){
    var c=(t.by&&t.by[String(i)])||0;
    var pill=document.createElement('div'); pill.className='pill';
    pill.innerHTML='<div class="n" style="color:'+PAL[i%PAL.length]+'">'+esc(c)+'</div><div class="l">'+esc(o)+'</div>';
    s.appendChild(pill);
  });
  var tot=document.createElement('div'); tot.className='pill';
  tot.innerHTML='<div class="n">'+esc(t.total||0)+'</div><div class="l">Усього голосів</div>';
  s.appendChild(tot);
}
function renderVotes(res){
  var t=res.results||{by:{},total:0}, opts=(res.poll&&res.poll.options)||[];
  renderStat(opts,t);
  var tb=document.querySelector('#tbl tbody');tb.innerHTML='';
  var head=document.getElementById('tblHead'), note=document.getElementById('votesNote');

  // АНОНІМНЕ за кодом: показуємо лише ЯКІ квартири проголосували (без особистих даних і без вибору)
  if(res.poll && res.poll.mode==='code'){
    head.innerHTML='<th>#</th><th>Час</th><th>Кв. №</th><th>Статус</th>';
    note.innerHTML='🕵️ <b>Анонімне голосування.</b> Видно лише, які квартири проголосували — але НЕ як саме вони проголосували. Усього проголосувало квартир: <b>'+(res.votedApts?res.votedApts.length:0)+'</b>.';
    (res.votedApts||[]).forEach(function(a,i){
      var tr=document.createElement('tr');
      tr.innerHTML='<td data-label="#">'+(i+1)+'</td><td data-label="Час">'+fmt(a.time)+'</td><td data-label="Кв. №"><b>'+esc(a.apt)+'</b></td><td data-label="Статус"><span class="tag t-yes">✔ проголосувала</span></td>';
      tb.appendChild(tr);
    });
    return;
  }
  head.innerHTML='<th>#</th><th>Час</th><th>Кв.№</th><th>ПІБ</th><th>Телефон</th><th>Відповідь</th>';
  note.innerHTML='Натисніть на рядок, щоб побачити повну інформацію (IP, місто, GPS, пристрій).';
  res.rows.forEach(function(v,i){
    var latN=parseFloat(v.lat), lonN=parseFloat(v.lon);
    var gpsOk=isFinite(latN)&&isFinite(lonN)&&Math.abs(latN)<=90&&Math.abs(lonN)<=180;
    var gps=gpsOk?'<a class="geo" target="_blank" rel="noopener noreferrer" href="https://maps.google.com/?q='+latN.toFixed(6)+','+lonN.toFixed(6)+'">'+latN.toFixed(4)+', '+lonN.toFixed(4)+'</a>':'—';
    var col=PAL[parseInt(v.choice,10)%PAL.length]||'#888';
    var tr=document.createElement('tr'); tr.className='vrow'; tr.style.cursor='pointer';
    tr.innerHTML='<td data-label="#">'+(i+1)+' <span style="color:var(--mut)">▸</span></td><td data-label="Час">'+fmt(v.time)+'</td><td data-label="Кв.№"><b>'+esc(v.apt)+'</b></td><td data-label="ПІБ">'+esc(v.fio)+'</td><td data-label="Телефон">'+esc(v.phone)+'</td>'+
      '<td data-label="Відповідь"><span class="tag" style="background:'+col+'33;color:'+col+'">'+esc(optLabel(opts,v.choice))+'</span></td>';
    var det=document.createElement('tr'); det.className='vdetail'; det.style.display='none';
    det.innerHTML='<td colspan="6"><div class="detgrid">'+
      detItem('Розташування',esc(v.place))+detItem('IP',esc(v.ip))+detItem('Місто',esc(v.ipCity))+
      detItem('Країна',esc(v.ipCountry))+detItem('GPS',gps)+detItem('Точність (м)',esc(v.acc))+
      detItem('Пристрій',esc(v.device))+'</div></td>';
    tr.onclick=function(){ var open=det.style.display!=='none'; det.style.display=open?'none':''; tr.querySelector('span').textContent=open?'▸':'▾'; };
    tb.appendChild(tr); tb.appendChild(det);
  });
}
function detItem(k,val){ return '<div class="detrow"><span>'+k+'</span><b>'+(val||'—')+'</b></div>'; }
function loadAdmins(){
  api('admin_list',{token:token()}).then(function(r){
    if(!r.ok)return;
    var meAd=r.admins.filter(function(a){return a.me;})[0]; if(meAd) document.getElementById('meBox').textContent='Ви: '+meAd.email;
    var pend=r.admins.filter(function(a){return a.status==='pending';}).length;
    document.getElementById('admState').innerHTML = '· '+r.admins.length+' всього' + (pend?' · <span style="color:#ffe39a">'+pend+' очікують</span>':'');
    var tb=document.querySelector('#adm tbody');tb.innerHTML='';
    r.admins.forEach(function(a){
      var st='<span class="st st-'+a.status+'">'+({active:'Активний',pending:'Очікує',banned:'Заблокований'}[a.status]||a.status)+'</span>';
      var act='';
      if(a.me){act='<span class="mut">(ви)</span>';}
      else{
        if(a.status==='pending')act+='<button class="tiny ok2" data-act="admin_approve" data-e="'+esc(a.email)+'">Підтвердити</button> ';
        if(a.status!=='banned')act+='<button class="tiny ban" data-act="admin_ban" data-e="'+esc(a.email)+'">Бан</button>';
        if(a.status==='banned')act+='<button class="tiny ok2" data-act="admin_unban" data-e="'+esc(a.email)+'">Розбанити</button>';
      }
      var tr=document.createElement('tr');
      tr.innerHTML='<td data-label="Email">'+esc(a.email)+'</td><td data-label="Статус">'+st+'</td><td data-label="Створено">'+fmt(a.created)+'</td><td data-label="Дії"><span class="tacts">'+act+'</span></td>';
      tb.appendChild(tr);
    });
    tb.querySelectorAll('button[data-act]').forEach(function(b){
      b.onclick=function(){ b.disabled=true; api(b.dataset.act,{token:token(),target:b.dataset.e}).then(function(rr){ if(!rr.ok)alert(rr.error||'Помилка'); loadAdmins(); }); };
    });
  });
}

function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function fmt(t){if(!t)return'';var d=new Date(t);if(isNaN(d))return esc(String(t));var p=function(n){return(n<10?'0':'')+n;};
  return p(d.getDate())+'.'+p(d.getMonth()+1)+'.'+d.getFullYear()+' '+p(d.getHours())+':'+p(d.getMinutes());}

/* ---------- Квартири та коди ---------- */
var SEL_PARADE=1, ALL_APTS=[];
function loadApartments(){
  api('admin_apartments',{token:token()}).then(function(r){
    if(!r.ok) return;
    if(!r.apartments.length){
      document.getElementById('aptSeedBox').style.display='block';
      document.getElementById('aptBody').style.display='none';
    } else {
      document.getElementById('aptSeedBox').style.display='none';
      document.getElementById('aptBody').style.display='block';
      ALL_APTS=r.apartments; buildParadeBtns(); renderFiltered();
    }
  });
}
function buildParadeBtns(){
  var w=document.getElementById('aptParade'); if(w.childElementCount) return;
  for(var i=1;i<=6;i++){(function(n){
    var b=document.createElement('button'); b.textContent='Парадне '+n; b.className=(n===SEL_PARADE?'':'alt'); b.className+=' tiny'; b.dataset.p=n;
    b.onclick=function(){ SEL_PARADE=n; document.getElementById('aptSearch').value=''; w.querySelectorAll('button').forEach(function(x){x.className='tiny alt';}); b.className='tiny'; renderFiltered(); };
    w.appendChild(b);
  })(i);}
}
function renderFiltered(){
  var q=document.getElementById('aptSearch').value.trim();
  var list = q ? ALL_APTS.filter(function(x){return String(x.apt_no)===q;})
               : ALL_APTS.filter(function(x){return x.parade===SEL_PARADE;});
  renderApartments(list);
}
document.getElementById('aptSearch').addEventListener('input',renderFiltered);
var IC_EDIT='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
var IC_COPY='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
var IC_SHARE='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>';
var IC_CHECK='<svg viewBox="0 0 24 24" fill="none" stroke="#22e07b" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>';
function shareCode(apt,code){
  var text='Код для голосування ЖБК «Метробудівник-3»\nКвартира № '+apt+'\nКод: '+code;
  if(navigator.share){ navigator.share({title:'Код голосування',text:text}).catch(function(){}); }
  else { navigator.clipboard&&navigator.clipboard.writeText(text); alert('Скопійовано (поділитися недоступне у цьому браузері):\n\n'+text); }
}
function copyCode(code,btn){
  if(navigator.clipboard){ navigator.clipboard.writeText(code).then(function(){ var t=btn.innerHTML; btn.innerHTML=IC_CHECK; setTimeout(function(){btn.innerHTML=t;},1200); }); }
  else { alert('Код: '+code); }
}
function renderApartments(list){
  var tb=document.querySelector('#aptTbl tbody'); tb.innerHTML='';
  if(!list.length){ tb.innerHTML='<tr><td colspan="6" style="color:var(--mut)">Нічого не знайдено</td></tr>'; return; }
  list.forEach(function(x){
    var tr=document.createElement('tr');
    tr.innerHTML='<td data-label="Кв. №"><span style="display:inline-block;background:rgba(255,138,61,.18);color:#ffb27a;font-weight:800;font-size:16px;padding:3px 11px;border-radius:8px">'+esc(x.apt_no)+'</span></td>'+
      '<td data-label="Парадне">'+esc(x.parade)+'</td>'+
      '<td data-label="Поверх">'+esc(x.floor)+'</td>'+
      '<td data-label="Код" class="wfull"><span class="codecell">'+
        '<b class="codeval" style="display:inline-block;background:rgba(34,224,123,.14);color:#9ff0c2;font-size:18px;font-weight:800;letter-spacing:2px;padding:5px 12px;border-radius:9px;border:1px solid rgba(34,224,123,.3)">'+esc(x.code)+'</b>'+
        '<button class="iconbtn" data-cp="'+esc(x.code)+'" title="Копіювати код">'+IC_COPY+'</button>'+
        '<button class="iconbtn" data-sh="'+esc(x.apt_no)+'~'+esc(x.code)+'" title="Поділитися">'+IC_SHARE+'</button></span></td>'+
      '<td data-label="Оновлено" style="color:var(--mut)">'+(x.code_updated?fmt(x.code_updated):'—')+'</td>'+
      '<td data-label="Дії"><button class="tiny ban" data-rg="'+esc(x.id)+'">Оновити</button></td>';
    tb.appendChild(tr);
  });
  tb.querySelectorAll('button[data-cp]').forEach(function(b){ b.onclick=function(){ copyCode(b.dataset.cp,b); }; });
  tb.querySelectorAll('button[data-sh]').forEach(function(b){ b.onclick=function(){ var p=b.dataset.sh.split('~'); shareCode(p[0],p[1]); }; });
  tb.querySelectorAll('button[data-rg]').forEach(function(b){
    b.onclick=function(){ if(!confirm('Оновити код цієї квартири? Старий код перестане діяти.'))return; b.disabled=true;
      api('admin_regen_code',{token:token(),id:+b.dataset.rg}).then(function(r){ b.disabled=false;
        if(r.ok){ var ap=ALL_APTS.filter(function(a){return a.id===+b.dataset.rg;})[0]; if(ap){ap.code=r.code;ap.code_updated=r.code_updated;} renderFiltered(); }
        else alert(r.error||'Помилка'); }); };
  });
}
document.getElementById('aptSeed').onclick=function(){
  var b=this; b.disabled=true;
  api('admin_seed_apartments',{token:token()}).then(function(r){ b.disabled=false; if(r.ok) loadApartments(); else alert(r.error||'Помилка'); });
};
document.getElementById('aptRegenAll').onclick=function(){
  var ans=prompt('⚠️ УВАГА! Це згенерує НОВІ коди для ВСІХ квартир — старі коди перестануть діяти, і їх доведеться роздавати заново.\n\nЩоб підтвердити, введіть слово великими літерами: ОНОВИТИ');
  if(ans===null) return;
  if(ans.trim().toUpperCase()!=='ОНОВИТИ'){ alert('Скасовано — слово не співпало.'); return; }
  var b=this; b.disabled=true;
  api('admin_regen_all',{token:token()}).then(function(r){ b.disabled=false; if(r.ok){alert('Оновлено кодів: '+r.count);loadApartments();} else alert(r.error||'Помилка'); });
};
document.getElementById('aptCsv').onclick=function(){
  api('admin_apartments',{token:token()}).then(function(r){
    if(!r.ok)return;
    var lines=['Кв №;Парадне;Поверх;Код'];
    r.apartments.forEach(function(x){ lines.push(x.apt_no+';'+x.parade+';'+x.floor+';'+x.code); });
    var blob=new Blob(['﻿'+lines.join('\n')],{type:'text/csv;charset=utf-8'});
    var a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='kvartyry-kody.csv'; a.click();
  });
};

/* ---------- PDF (рендер з HTML → кирилиця коректна, білий фон для друку) ---------- */
function pct(n,t){return t?Math.round(n/t*100):0;}
function today(){var d=new Date(),p=function(n){return(n<10?'0':'')+n;};return p(d.getDate())+'.'+p(d.getMonth()+1)+'.'+d.getFullYear();}

function elementToPdf(el,filename,orient){
  el.style.position='fixed';el.style.left='-10000px';el.style.top='0';document.body.appendChild(el);
  return html2canvas(el,{scale:2,backgroundColor:'#ffffff'}).then(function(canvas){
    var pdf=new jspdf.jsPDF(orient||'p','mm','a4');
    var pw=pdf.internal.pageSize.getWidth(), ph=pdf.internal.pageSize.getHeight();
    var pagePx=Math.floor(canvas.width*ph/pw), pos=0, first=true;
    while(pos<canvas.height){
      var h=Math.min(pagePx,canvas.height-pos);
      var slice=document.createElement('canvas');slice.width=canvas.width;slice.height=h;
      var ctx=slice.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,slice.width,h);
      ctx.drawImage(canvas,0,pos,canvas.width,h,0,0,canvas.width,h);
      if(!first)pdf.addPage();
      pdf.addImage(slice,'PNG',0,0,pw,h*pw/canvas.width);
      first=false;pos+=pagePx;
    }
    document.body.removeChild(el);pdf.save(filename);
  });
}

function col(count,label,clr,p){
  return '<div style="flex:1;border:1px solid #e2e8f0;border-top:6px solid '+clr+';border-radius:14px;padding:26px 14px;text-align:center;">'+
    '<div style="font-family:Unbounded,Arial;font-weight:800;font-size:56px;line-height:1;color:'+clr+';">'+count+'</div>'+
    '<div style="font-weight:700;font-size:17px;margin-top:12px;color:#0f172a;">'+label+'</div>'+
    '<div style="font-size:15px;color:#64748b;margin-top:4px;">'+p+'%</div></div>';
}
function pdfShort(){
  var r=DATA.results, el=document.createElement('div');
  el.style.cssText='width:794px;background:#fff;color:#0f172a;font-family:Manrope,Arial,sans-serif;padding:56px 56px;box-sizing:border-box;';
  el.innerHTML=
    '<div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #0f172a;padding-bottom:16px;">'+
      '<div style="font-family:Unbounded,Arial;font-weight:700;font-size:27px;">ЖБК «Метробудівник-3»</div>'+
      '<div style="font-size:14px;color:#64748b;">'+today()+'</div></div>'+
    '<div style="font-size:24px;font-weight:700;margin:30px 0 4px;">'+esc((DATA.poll&&DATA.poll.question)||'Голосування')+'</div>'+
    '<div style="font-size:15px;color:#64748b;margin-bottom:30px;">Результати голосування</div>'+
    '<div style="display:flex;gap:18px;flex-wrap:wrap;">'+
      ((DATA.poll&&DATA.poll.options)||[]).map(function(o,i){ var c=(r.by&&r.by[String(i)])||0; return col(c,esc(o),PAL[i%PAL.length],pct(c,r.total)); }).join('')+
    '</div>'+
    '<div style="margin-top:40px;font-family:Unbounded,Arial;font-weight:700;font-size:26px;text-align:center;">Усього голосів: '+esc(r.total)+'</div>'+
    '<div style="margin-top:48px;font-size:12px;color:#94a3b8;border-top:1px solid #e2e8f0;padding-top:12px;text-align:center;">Голосування мешканців ЖБК «Метробудівник-3»</div>';
  elementToPdf(el,'golosuvannya-korotko.pdf','p');
}

function pdfFull(){
  var r=DATA.results, el=document.createElement('div');
  var rows=DATA.rows.map(function(x,i){
    var clr=PAL[parseInt(x.choice,10)%PAL.length]||'#475569';
    var gps=(x.lat&&x.lon)?((+x.lat).toFixed(4)+', '+(+x.lon).toFixed(4)):'—';
    return '<tr>'+
      '<td style="padding:7px 6px;border-bottom:1px solid #eef2f7;">'+(i+1)+'</td>'+
      '<td style="padding:7px 6px;border-bottom:1px solid #eef2f7;">'+fmt(x.time)+'</td>'+
      '<td style="padding:7px 6px;border-bottom:1px solid #eef2f7;font-weight:700;">'+esc(x.apt)+'</td>'+
      '<td style="padding:7px 6px;border-bottom:1px solid #eef2f7;">'+esc(x.fio)+'</td>'+
      '<td style="padding:7px 6px;border-bottom:1px solid #eef2f7;">'+esc(x.phone)+'</td>'+
      '<td style="padding:7px 6px;border-bottom:1px solid #eef2f7;font-weight:700;color:'+clr+';">'+esc(optLabel((DATA.poll&&DATA.poll.options)||[],x.choice))+'</td>'+
      '<td style="padding:7px 6px;border-bottom:1px solid #eef2f7;">'+esc(x.ip)+'</td>'+
      '<td style="padding:7px 6px;border-bottom:1px solid #eef2f7;">'+esc(x.ipCity)+'</td>'+
      '<td style="padding:7px 6px;border-bottom:1px solid #eef2f7;">'+esc(x.ipCountry)+'</td>'+
      '<td style="padding:7px 6px;border-bottom:1px solid #eef2f7;">'+gps+'</td>'+
      '<td style="padding:7px 6px;border-bottom:1px solid #eef2f7;">'+esc(x.device)+'</td></tr>';
  }).join('');
  el.style.cssText='width:1123px;background:#fff;color:#0f172a;font-family:Manrope,Arial,sans-serif;padding:46px 46px;box-sizing:border-box;';
  el.innerHTML=
    '<div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #0f172a;padding-bottom:14px;">'+
      '<div style="font-family:Unbounded,Arial;font-weight:700;font-size:23px;">ЖБК «Метробудівник-3» — детальний звіт</div>'+
      '<div style="font-size:13px;color:#64748b;">'+today()+'</div></div>'+
    '<div style="font-size:18px;font-weight:700;margin:20px 0 6px;">'+esc((DATA.poll&&DATA.poll.question)||'Голосування')+'</div>'+
    '<div style="font-size:14px;margin-bottom:20px;">'+
      ((DATA.poll&&DATA.poll.options)||[]).map(function(o,i){ var c=(r.by&&r.by[String(i)])||0; return '<b style="color:'+PAL[i%PAL.length]+';">'+esc(o)+': '+c+' ('+pct(c,r.total)+'%)</b>'; }).join('　　')+
      '　　<b>Усього: '+esc(r.total)+'</b></div>'+
    '<table style="width:100%;border-collapse:collapse;font-size:12px;">'+
      '<thead><tr style="background:#f1f5f9;">'+
        ['#','Час','Кв.№','ПІБ власника','Телефон','Відповідь','IP','Місто','Країна','GPS','Пристрій']
          .map(function(h){return '<th style="padding:9px 6px;text-align:left;border-bottom:2px solid #cbd5e1;">'+h+'</th>';}).join('')+
      '</tr></thead><tbody>'+rows+'</tbody></table>';
  elementToPdf(el,'golosuvannya-detalno.pdf','l');
}
document.getElementById('pdfShort').onclick=pdfShort;
document.getElementById('pdfFull').onclick=pdfFull;

/* ---------- Публікація в Telegram ---------- */
function tgPreview(){
  var r=DATA.results, opts=(DATA.poll&&DATA.poll.options)||[];
  var lines=opts.map(function(o,i){ var c=(r.by&&r.by[String(i)])||0; return '• '+o+': '+c+' ('+pct(c,r.total)+'%)'; }).join('\n');
  return 'Голосування ЖБК «Метробудівник-3»\n'+((DATA.poll&&DATA.poll.question)||'')+'\n\n'+lines+'\n\n👥 Усього голосів: '+r.total;
}
document.getElementById('tgPublish').onclick=function(){
  var b=this;
  if(!DATA||!DATA.poll){ alert('Спочатку оберіть голосування'); return; }
  if(!confirm('Опублікувати результати в Telegram-канал?\n\n'+tgPreview())) return;
  b.disabled=true;
  api('admin_publish',{token:token(),poll_id:DATA.poll.id}).then(function(res){
    b.disabled=false;
    if(res.ok) alert('✅ Опубліковано в Telegram-канал.');
    else alert('Помилка: '+(res.error||'не вдалося надіслати'));
  });
};

/* ---------- Налаштування Telegram ---------- */
document.getElementById('tgToggle').onclick=function(){
  var b=document.getElementById('tgBody'), open=b.style.display!=='none';
  b.style.display=open?'none':'block';
  document.getElementById('tgChevron').textContent=open?'▸':'▾';
};
document.getElementById('admToggle').onclick=function(){
  var b=document.getElementById('admBody'), open=b.style.display!=='none';
  b.style.display=open?'none':'block';
  document.getElementById('admChevron').textContent=open?'▸':'▾';
};
function loadTgSettings(){
  api('admin_get_settings',{token:token()}).then(function(r){
    if(!r.ok)return;
    document.getElementById('tgChannel').value=r.tg_channel||'';
    document.getElementById('tgToken').placeholder = r.tg_token_set ? '•••••• (токен збережено, введіть новий для заміни)' : 'напр. 123456:ABC-DEF...';
    document.getElementById('tgState').textContent = r.tg_token_set ? '· налаштовано ✅' : '· не налаштовано';
  });
}
document.getElementById('tgSave').onclick=function(){
  var b=this; b.disabled=true;
  api('admin_save_settings',{token:token(),tg_token:document.getElementById('tgToken').value.trim(),tg_channel:document.getElementById('tgChannel').value.trim()}).then(function(r){
    b.disabled=false;
    if(r.ok){ setMsg('tgMsg','Збережено ✅','ok'); document.getElementById('tgToken').value=''; loadTgSettings(); }
    else setMsg('tgMsg',r.error||'Помилка','err');
  });
};
document.getElementById('tgTest').onclick=function(){
  var b=this; b.disabled=true; setMsg('tgMsg','Надсилаємо тест…','info');
  api('admin_test_telegram',{token:token()}).then(function(r){
    b.disabled=false;
    if(r.ok) setMsg('tgMsg','✅ Тест надіслано в канал.','ok');
    else setMsg('tgMsg','Помилка: '+(r.error||''),'err');
  });
};
