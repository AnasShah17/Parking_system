const DB_KEY = 'pb_demo_v1';
const bc = ('BroadcastChannel' in window) ? new BroadcastChannel('parking_channel') : null;
const POLL_MS = 90000;

function sha256hex(str) {
  const enc = new TextEncoder();
  return crypto.subtle.digest('SHA-256', enc.encode(str)).then(buf => {
    return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join('');
  });
}

function nowIso(){ return new Date().toISOString(); }

function uid(prefix='id'){ return prefix + '_' + Math.random().toString(36).slice(2,9); }
function bookingNumber(){ return 'BK-' + Date.now().toString(36).toUpperCase().slice(-8) + '-' + Math.random().toString(36).slice(2,5).toUpperCase(); }

function loadState(){
  const raw = localStorage.getItem(DB_KEY);
  if(!raw) return null;
  try{ return JSON.parse(raw); }catch(e){ return null; }
}
function saveState(state){
  localStorage.setItem(DB_KEY, JSON.stringify(state));
  
  const event = {type:'state_update', at: nowIso()};
  if(bc) bc.postMessage(event); else localStorage.setItem('pb_event', JSON.stringify(event));
}

function ensureInit(){
  let s = loadState();
  if(s) return s;
 
  const adminPass = 'admin123';
  const now = nowIso();
  const seed = {
    users: [],
    areas: [],
    bookings: [],
    feedback: [],
    logs: [],
    createdAt: now
  };
 
  sha256hex('admin@admin.local:' + adminPass).then(hash=>{
    seed.users.push({
      id: uid('u'), name: 'Admin', email: 'admin@admin.local', passHash: hash, role: 'admin', createdAt: now
    });
 
    const areas = [
      { name: 'Central Plaza', address: '12 Central Ave', id: uid('a'), slots: [] },
      { name: 'Riverside Lot', address: '4 Riverside Dr', id: uid('a'), slots: [] },
      { name: 'Mall Parking', address: 'Mall Road', id: uid('a'), slots: [] }
    ];

    areas[0].slots = [
      { id: uid('s'), code:'C-1', type:'normal' }, { id: uid('s'), code:'C-2', type:'normal' }, { id: uid('s'), code:'C-3', type:'disabled' }
    ];
    areas[1].slots = [
      { id: uid('s'), code:'R-1', type:'normal' }, { id: uid('s'), code:'R-2', type:'reserved' }
    ];
    areas[2].slots = [
      { id: uid('s'), code:'M-1', type:'normal' }, { id: uid('s'), code:'M-2', type:'normal' }, { id: uid('s'), code:'M-3', type:'reserved' }
    ];
    seed.areas = areas;
    saveState(seed);
    log('System', 'Initialized demo data (admin@admin.local / admin123)');
    render();
  });

  s = {users:[], areas:[], bookings:[], feedback:[], logs: [], createdAt: now};
  saveState(s);
  return s;
}


const api = {

  register({name,email,password}) {
    return new Promise(async (res, rej) => {
      const s = loadState();
      if(!s) return rej('Storage missing');
      if(s.users.some(u=>u.email.toLowerCase()===email.toLowerCase())) return rej('Email already registered');
      const passHash = await sha256hex(email.toLowerCase() + ':' + password);
      const user = {id: uid('u'), name, email: email.toLowerCase(), passHash, role:'user', createdAt: nowIso()};
      s.users.push(user);
      saveState(s);
      log(email, 'Registered');
      res({ok:true, user:{id:user.id,name:user.name,email:user.email,role:user.role}});
    });
  },
  login({email,password}) {
    return new Promise(async (res, rej) => {
      const s = loadState();
      const user = s.users.find(u=>u.email.toLowerCase()===email.toLowerCase());
      if(!user) return rej('No user found');
      const passHash = await sha256hex(email.toLowerCase() + ':' + password);
      if(passHash !== user.passHash) return rej('Invalid password');
     

      const token = uid('t');
      localStorage.setItem('pb_session', JSON.stringify({userId:user.id, token, createdAt:nowIso()}));
      log(user.email, 'Logged in');
      res({ok:true, token, user:{id:user.id,name:user.name,email:user.email,role:user.role}});
    });
  },
  logout(){ localStorage.removeItem('pb_session'); return Promise.resolve(); },

  getCurrentUser(){
    const s = loadState();
    const sess = JSON.parse(localStorage.getItem('pb_session') || 'null');
    if(!sess) return null;
    return s.users.find(u=>u.id === sess.userId) || null;
  },

  listAreas(){
    return new Promise(res=>{
      const s = loadState(); res(s.areas || []);
    });
  },
  addArea(area){
    return new Promise(res=>{
      const s = loadState();
      const newA = {...area, id: uid('a'), slots: area.slots||[]};
      s.areas.push(newA);
      saveState(s);
      log('admin', `Added area ${area.name}`);
      res(newA);
    });
  },
  updateArea(areaId, data){
    return new Promise(res=>{
      const s = loadState();
      const a = s.areas.find(x=>x.id===areaId);
      if(!a) return res(null);
      Object.assign(a, data);
      saveState(s);
      log('admin', `Updated area ${a.name}`);
      res(a);
    });
  },
  removeArea(areaId){
    return new Promise(res=>{
      const s = loadState();
      s.areas = s.areas.filter(x=>x.id!==areaId);
    

      s.bookings = s.bookings.filter(b=>b.areaId !== areaId);
      saveState(s);
      log('admin', `Removed area ${areaId}`);
      res(true);
    });
  },
  addSlot(areaId, slot){
    return new Promise(res=>{
      const s = loadState();
      const a = s.areas.find(x=>x.id===areaId);
      if(!a) return res(null);
      const newS = {...slot, id: uid('s')};
      a.slots.push(newS);
      saveState(s);
      log('admin', `Added slot ${newS.code} to ${a.name}`);
      res(newS);
    });
  },
  removeSlot(areaId, slotId){
    return new Promise(res=>{
      const s = loadState();
      const a = s.areas.find(x=>x.id===areaId);
      if(!a) return res(null);
      a.slots = a.slots.filter(slt=>slt.id!==slotId);
      // remove bookings for slot
      s.bookings = s.bookings.filter(b=>b.slotId !== slotId);
      saveState(s);
      log('admin', `Removed slot ${slotId} from ${a.name}`);
      res(true);
    });
  },

 
  createBooking({userId, areaId, slotId, fromIso, toIso, note}){
    return new Promise((res, rej)=>{
      const s = loadState();
      const slot = s.areas.flatMap(a=>a.slots.map(sl=>({...sl, areaId: a.id, areaName: a.name}))).find(s=>s.id===slotId);
      if(!slot) return rej('Slot not found');
      // check overlap
      const from = new Date(fromIso), to = new Date(toIso);
      if(isNaN(from) || isNaN(to) || from >= to) return rej('Invalid date range');
      const conflict = s.bookings.find(b => b.slotId===slotId && !(new Date(b.to) <= from || new Date(b.from) >= to));
      if(conflict) return rej('Slot already booked for selected time');
      const bk = {
        id: uid('bk'), bookingNo: bookingNumber(), userId, areaId, slotId,
        from: from.toISOString(), to: to.toISOString(), note: note||'', createdAt: nowIso()
      };
      s.bookings.push(bk);
      saveState(s);
      logUserAndNotify(userId, `Booking confirmed ${bk.bookingNo} (${slot.areaName} / ${slot.code})`, {booking:bk});
      res(bk);
    });
  },

  cancelBooking(bookingId, canceledBy){
    return new Promise(res=>{
      const s = loadState();
      const idx = s.bookings.findIndex(b=>b.id===bookingId);
      if(idx === -1) return res(false);
      const bk = s.bookings.splice(idx,1)[0];
      saveState(s);
      logUserAndNotify(bk.userId, `Booking canceled ${bk.bookingNo} (by ${canceledBy||'user'})`, {booking:bk});
      res(true);
    });
  },

  listBookings(filter={}) {
    return new Promise(res=>{
      const s = loadState();
      let arr = s.bookings.slice();
      if(filter.userId) arr = arr.filter(b=>b.userId===filter.userId);
      if(filter.areaId) arr = arr.filter(b=>b.areaId===filter.areaId);
      if(filter.date) {
        const dd = new Date(filter.date);
        arr = arr.filter(b => new Date(b.from).toDateString() === dd.toDateString());
      }
      res(arr);
    });
  },

 

  submitFeedback({userId, text}){
    return new Promise(res=>{
      const s = loadState();
      const f = {id:uid('f'), userId, text, reply:null, createdAt: nowIso()};
      s.feedback.push(f); saveState(s);
      logUserAndNotify(userId, 'Feedback submitted', {feedback:f});
      res(f);
    });
  },
  replyFeedback(feedId, replyText){
    return new Promise(res=>{
      const s = loadState();
      const f = s.feedback.find(x=>x.id===feedId);
      if(!f) return res(null);
      f.reply = {text:replyText, repliedAt: nowIso()};
      saveState(s);
      res(f);
    });
  }
};


function getLogs(){ const s = loadState(); return s.logs || []; }
function logUserAndNotify(userId, message, meta){
  const s = loadState();
  const u = s.users.find(x=>x.id===userId) || {email:'unknown'};
  const logEntry = {id:uid('l'), who: u.email, message, meta:meta||null, at: nowIso()};
  s.logs = s.logs||[]; s.logs.unshift(logEntry); saveState(s);


  s.logs.unshift({id:uid('l'), who:'system', message:`Email sent to ${u.email}: ${message}`, at:nowIso()});
  saveState(s);
}
function log(who, message){
  const s = loadState();
  s.logs = s.logs||[]; s.logs.unshift({id:uid('l'), who, message, at: nowIso()}); saveState(s);
}


function setupRealtime(onEvent){
  if(bc){
    bc.onmessage = (ev) => { onEvent(ev.data); updateNoti('Real-time update'); render(); };
  } else {
    window.addEventListener('storage', (ev)=>{
      if(ev.key === 'pb_event') {
        onEvent(JSON.parse(ev.newValue)); updateNoti('Storage update'); render();
      }
    });
  }
 
  setInterval(()=>{ onEvent({type:'poll', at: nowIso()}); render(); }, POLL_MS);
}

function updateNoti(txt){
  const pill = document.getElementById('noti-pill');
  pill.textContent = txt;
  setTimeout(()=>pill.textContent = 'Real-time ✅', 1500);
}


function $(q, el=document){return el.querySelector(q)}
function $all(q, el=document){return Array.from(el.querySelectorAll(q))}

function renderAuth(){
  const auth = api.getCurrentUser();
  const el = document.getElementById('auth-area');
  if(!auth){
    el.innerHTML = `<button class="btn ghost" id="nav-login">Login</button> <button class="btn" id="nav-register">Register</button>`;
    $('#nav-login').onclick = () => showLogin();
    $('#nav-register').onclick = () => showRegister();
  } else {
    el.innerHTML = `<span class="muted">Hi, <strong>${auth.name}</strong></span> <button class="btn ghost" id="nav-logout">Logout</button>`;
    $('#nav-logout').onclick = async ()=>{ await api.logout(); render(); }
  }
}

function renderLogs(){
  const logs = getLogs();
  const root = document.getElementById('log-area');
  root.innerHTML = logs.slice(0,20).map(l => `<div style="padding:6px;border-radius:8px;margin-bottom:8px;background:#fbfeff"><div class="small"><strong>${l.who}</strong> <span class="muted">• ${new Date(l.at).toLocaleString()}</span></div><div style="margin-top:6px">${l.message}</div></div>`).join('');
}

function routeTo(name){ window.location.hash = '#' + name; }
function currentRoute(){ return location.hash.replace('#','') || 'home'; }

function render(){
  ensureInit();
  renderAuth();
  renderLogs();
  navigate(currentRoute());

  $all('nav a').forEach(a => a.classList.toggle('active', a.getAttribute('data-route') === currentRoute()));
}

function navigate(route){
  const main = document.getElementById('main');
  const user = api.getCurrentUser();
  if(route === 'home'){
    renderHome(main, user); return;
  }
  if(route === 'areas'){
    renderAreas(main, user); return;
  }
  if(route === 'mybookings'){
    if(!user) return showLogin();
    renderMyBookings(main, user); return;
  }
  if(route === 'feedback'){
    if(!user) return showLogin();
    renderFeedback(main, user); return;
  }
  if(route === 'admin'){
    if(!user || user.role!=='admin') return main.innerHTML = `<div class="muted">Admin access only. Please login as admin.</div>`;
    renderAdmin(main, user); return;
  }
  renderHome(main, user);
}


function renderHome(el, user){
  const s = loadState();
  el.innerHTML = `
    <div style="display:flex;gap:10px;align-items:center;justify-content:space-between">
      <div><h2>Parking Areas</h2><div class="muted">See availability & book a slot</div></div>
      <div class="flex">
        <label class="small">Check for</label>
        <input id="check-dt" type="datetime-local" style="width:220px;border-radius:8px;margin-left:10px" />
        <button class="btn" id="check-now">Now</button>
      </div>
    </div>
    <div style="margin-top:12px" class="area-grid">
      ${s.areas.map(a => {
        const total = a.slots.length;
        const available = a.slots.filter(sl => isSlotAvailable(sl.id, document.getElementById('check-dt') ? document.getElementById('check-dt').value : '')).length;
        return `<div class="area-card">
          <div style="display:flex;align-items:center;gap:10px">
            <div><strong>${a.name}</strong><div class="muted">${a.address}</div></div>
            <div class="right"><div class="pill">${available}/${total} free</div></div>
          </div>
          <div style="margin-top:10px" class="chips">
            ${a.slots.map(sl => `<span class="slot ${sl.type}">${sl.code} · ${sl.type}</span>`).join('')}
          </div>
          <div style="margin-top:10px" class="small muted">Slots: ${a.slots.length}</div>
          <div style="margin-top:12px"><button class="btn" onclick="openAreaDetail('${a.id}')">View & Book</button></div>
        </div>`}).join('')}
    </div>`;

  const dt = $('#check-dt');
  if(dt) dt.value = new Date().toISOString().slice(0,16);
  $('#check-now').onclick = ()=>{ dt.value = new Date().toISOString().slice(0,16); render(); };
}

function openAreaDetail(areaId){
  routeTo('areas');
  setTimeout(()=>{ document.querySelector(`[data-area-id="${areaId}"] .btn.view` )?.click(); }, 50);
}

function renderAreas(el, user){
  const s = loadState();
  el.innerHTML = `<h2>Areas & Slots</h2>
  <div class="muted">Click an area to see slots and make bookings</div>
  <div style="margin-top:12px" class="area-grid">
    ${s.areas.map(a => `<div class="area-card">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <div>
          <strong>${a.name}</strong><div class="muted">${a.address}</div>
        </div>
        <div>
          <button class="btn ghost view" onclick="renderAreaDetail('${a.id}')">Open</button>
        </div>
      </div>
    </div>`).join('')}
  </div>
  ${user && user.role==='admin' ? `<hr/><h3>Admin: Add Area</h3>
  <div>
    <label>Name</label><input id="new-area-name" />
    <label>Address</label><input id="new-area-address" />
    <button class="btn" id="add-area-btn">Add Area</button>
  </div>` : ''}`;

  if(user && user.role==='admin'){
    $('#add-area-btn').onclick = async ()=> {
      const name = $('#new-area-name').value.trim(); const addr = $('#new-area-address').value.trim();
      if(!name) return alert('Name required');
      await api.addArea({name, address:addr, slots:[]}); render();
    };
  }
}

window.renderAreaDetail = function(areaId){
  const s = loadState(); const a = s.areas.find(x=>x.id===areaId);
  const user = api.getCurrentUser();
  if(!a) return alert('Area not found');
  const html = `<div style="display:flex;justify-content:space-between;align-items:center">
    <div><h2>${a.name}</h2><div class="muted">${a.address}</div></div>
    <div><button class="btn ghost" onclick="render()">Back</button></div>
  </div>
  <div style="margin-top:12px;display:flex;gap:12px">
    <div style="flex:1">
      <div class="muted">Slots</div>
      <div style="margin-top:8px" class="chips">
        ${a.slots.map(sl => `<div style="padding:10px;border-radius:8px;border:1px solid #eef6ff;background:#fff;margin:6px;display:inline-block;width:160px">
          <div><strong>${sl.code}</strong></div>
          <div class="small muted">${sl.type}</div>
          <div style="margin-top:8px"><button class="btn" onclick="openBookingModal('${a.id}','${sl.id}')">Book</button>
            ${user && user.role==='admin' ? `<button class="btn ghost" onclick="removeSlotConfirm('${a.id}','${sl.id}')">Remove</button>` : ''}</div>
        </div>`).join('')}
      </div>
      ${user && user.role==='admin' ? `<hr/><h4>Add Slot</h4>
      <label>Code</label><input id="new-slot-code" />
      <label>Type</label><select id="new-slot-type"><option value="normal">Normal</option><option value="disabled">Disabled</option><option value="reserved">Reserved</option></select>
      <button class="btn" id="add-slot-btn" style="margin-top:8px">Add Slot</button>` : ''}
    </div>
    <div style="width:360px">
      <div class="muted">Availability (Now)</div>
      <div style="margin-top:8px">
        ${a.slots.map(sl => {
          const avail = isSlotAvailable(sl.id) ? 'Available' : 'Booked';
          return `<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #f1f7ff"><div><strong>${sl.code}</strong><div class="small muted">${sl.type}</div></div><div class="small">${avail}</div></div>`;
        }).join('')}
      </div>
    </div>
  </div>`;
  document.getElementById('main').innerHTML = html;
  if(user && user.role==='admin'){
    $('#add-slot-btn').onclick = async ()=> {
      const code = $('#new-slot-code').value.trim(), type = $('#new-slot-type').value;
      if(!code) return alert('Slot code required');
      await api.addSlot(areaId, {code,type});
      render();
      setTimeout(()=>renderAreaDetail(areaId), 120);
    };
  }
};

function removeSlotConfirm(areaId, slotId){
  if(!confirm('Remove slot? This deletes associated bookings.')) return;
  api.removeSlot(areaId, slotId).then(()=>{ render(); });
}

function isSlotAvailable(slotId, dtIso){
  const s = loadState();
  const now = dtIso ? new Date(dtIso) : new Date();
 

  const found = s.bookings.find(b => b.slotId===slotId && new Date(b.from) <= now && new Date(b.to) > now);
  return !found;
}

function openBookingModal(areaId, slotId){
  const user = api.getCurrentUser();
  if(!user) return showLogin();
  const a = loadState().areas.find(x=>x.id===areaId);
  const sl = a.slots.find(x=>x.id===slotId);
  showModal(`
    <h3>Book ${a.name} · ${sl.code}</h3>
    <label>From</label><input type="datetime-local" id="bk-from" />
    <label>To</label><input type="datetime-local" id="bk-to" />
    <label>Note (optional)</label><input id="bk-note" />
    <div style="margin-top:12px;display:flex;gap:8px;justify-content:flex-end"><button class="btn ghost" id="bk-close">Close</button><button class="btn" id="bk-submit">Confirm Booking</button></div>
  `);
  $('#bk-from').value = new Date().toISOString().slice(0,16);
  $('#bk-to').value = new Date(Date.now()+3600000).toISOString().slice(0,16); // +1hr
  $('#bk-close').onclick = closeModal;
  $('#bk-submit').onclick = async ()=>{
    try{
      await api.createBooking({userId:user.id, areaId, slotId, fromIso: $('#bk-from').value, toIso: $('#bk-to').value, note: $('#bk-note').value});
      closeModal();
      alert('Booking confirmed (simulated). Check My Bookings.');
      render();
    }catch(e){
      alert('Booking failed: ' + e);
    }
  };
}


function renderMyBookings(el, user){
  api.listBookings({userId:user.id}).then(bookings=>{
    const s = loadState();
    el.innerHTML = `<h2>My Bookings</h2><div class="muted">Your active bookings</div>
      <table style="margin-top:12px">
        <thead><tr><th>Booking No</th><th>Area/Slot</th><th>From — To</th><th></th></tr></thead>
        <tbody>
        ${bookings.map(b => {
          const area = s.areas.find(a=>a.id===b.areaId);
          const slot = area?.slots.find(s=>s.id===b.slotId);
          return `<tr><td><strong>${b.bookingNo}</strong><div class="small muted">${new Date(b.createdAt).toLocaleString()}</div></td><td>${area?.name} · ${slot?.code || '—'}</td><td>${new Date(b.from).toLocaleString()} — ${new Date(b.to).toLocaleString()}</td><td><button class="btn ghost" onclick="cancelBooking('${b.id}')">Cancel</button></td></tr>`;
        }).join('')}
        </tbody>
      </table>`;
  });
}
window.cancelBooking = function(bkId){ if(!confirm('Cancel booking?')) return; api.cancelBooking(bkId,'user').then(()=>{alert('Canceled'); render();}); }


function renderFeedback(el, user){
  const s = loadState();
  el.innerHTML = `<h2>Feedback</h2><div class="muted">Send feedback to admin</div>
    <div style="margin-top:12px">
      <label>Your message</label><textarea id="fb-text" rows="4"></textarea>
      <div style="margin-top:8px"><button class="btn" id="fb-send">Send</button></div>
    </div>
    <hr/>
    <h3>Your previous feedback</h3>
    <div id="fb-list" style="margin-top:8px"></div>`;
  $('#fb-send').onclick = async ()=>{
    const text = $('#fb-text').value.trim(); if(!text) return alert('Enter a message');
    await api.submitFeedback({userId:user.id, text});
    $('#fb-text').value = ''; render();
  };
  const my = s.feedback.filter(f=>f.userId===user.id);
  $('#fb-list').innerHTML = my.map(f => `<div style="background:#fbfeff;padding:10px;border-radius:8px;margin-bottom:8px"><div class="small muted">${new Date(f.createdAt).toLocaleString()}</div><div style="margin-top:6px">${f.text}</div>${f.reply ? `<div style="margin-top:8px;border-left:3px solid #e5f4ff;padding-left:8px"><div class="small muted">Admin reply</div><div>${f.reply.text}</div></div>` : ''}</div>`).join('');
}


function renderAdmin(el, user){
  const s = loadState();
  el.innerHTML = `<h2>Admin Dashboard</h2><div class="muted">Manage bookings, areas, feedback</div>
    <div style="margin-top:12px;display:flex;gap:12px">
      <div style="width:48%">
        <h3>Bookings</h3>
        <div style="display:flex;gap:6px"><select id="adm-filter-area"><option value="">All areas</option>${s.areas.map(a=>`<option value="${a.id}">${a.name}</option>`).join('')}</select><input id="adm-filter-date" type="date" /><input id="adm-filter-user" placeholder="user email" /></div>
        <div style="margin-top:8px" id="adm-bookings"></div>
      </div>
      <div style="width:48%">
        <h3>Feedback</h3>
        <div id="adm-feedback-list">${s.feedback.map(f=>`<div style="padding:8px;border-radius:8px;background:#fbfeff;margin-bottom:8px"><div class="small muted">${new Date(f.createdAt).toLocaleString()} • ${s.users.find(u=>u.id===f.userId)?.email || 'unknown'}</div><div style="margin-top:6px">${f.text}</div><div style="margin-top:8px">${f.reply ? `<div class="small muted">Replied</div><div>${f.reply.text}</div>` : `<input placeholder="Reply..." id="reply-${f.id}"/><button class="btn" onclick="replyFeedback('${f.id}')">Reply</button>`}</div></div>`).join('')}</div>
      </div>
    </div>

    <hr/>
    <h3>Areas & Slots</h3>
    <div class="muted">Manage areas and slots</div>
    <div style="margin-top:8px">${s.areas.map(a=>`<div style="padding:8px;border-radius:8px;background:#fff;margin-bottom:10px"><strong>${a.name}</strong> <div class="small muted">${a.address}</div><div style="margin-top:8px"><button class="btn ghost" onclick="removeAreaConfirm('${a.id}')">Remove Area</button></div><div style="margin-top:8px" class="small muted">Slots: ${a.slots.length}</div></div>`).join('')}</div>
  `;
  const renderBookings = ()=> {
    const area = $('#adm-filter-area').value;
    const date = $('#adm-filter-date').value;
    const email = $('#adm-filter-user').value.trim().toLowerCase();
    const filters = {};
    if(area) filters.areaId = area;
    if(date) filters.date = date;
    api.listBookings(filters).then(list=>{
      if(email) list = list.filter(b => (loadState().users.find(u=>u.id===b.userId)?.email||'').includes(email));
      $('#adm-bookings').innerHTML = `<table><thead><tr><th>No</th><th>User</th><th>Area/Slot</th><th>From</th><th></th></tr></thead><tbody>${list.map(b=>{
        const user = loadState().users.find(u=>u.id===b.userId);
        const area = loadState().areas.find(a=>a.id===b.areaId);
        const slot = area?.slots.find(s=>s.id===b.slotId);
        return `<tr><td>${b.bookingNo}</td><td>${user?.email || '—'}</td><td>${area?.name}·${slot?.code || '—'}</td><td>${new Date(b.from).toLocaleString()}</td><td><button class="btn ghost" onclick="adminCancelBooking('${b.id}')">Cancel</button></td></tr>`;
      }).join('')}</tbody></table>`;
    });
  };
  $('#adm-filter-area').onchange = renderBookings;
  $('#adm-filter-date').onchange = renderBookings;
  $('#adm-filter-user').oninput = renderBookings;
  renderBookings();
}

window.adminCancelBooking = function(id){
  if(!confirm('Cancel booking?')) return;
  api.cancelBooking(id, 'admin').then(()=>{ alert('Canceled'); render(); });
};
window.replyFeedback = function(fid){
  const val = $(`#reply-${fid}`).value.trim();
  if(!val) return alert('Reply required');
  api.replyFeedback(fid, val).then(()=>{ alert('Replied'); render(); });
};
function removeAreaConfirm(id){ if(!confirm('Remove area and its bookings?')) return; api.removeArea(id).then(()=>render()); }


function showModal(html){
  const root = document.getElementById('modal-root'); root.style.display = 'block';
  root.innerHTML = `<div class="modal" onclick="closeModal()"><div class="card" onclick="event.stopPropagation()">${html}</div></div>`;
}
function closeModal(){ const root = document.getElementById('modal-root'); root.style.display='none'; root.innerHTML=''; }

function showLogin(){
  showModal(`<h3>Login</h3>
    <label>Email</label><input id="login-email" />
    <label>Password</label><input id="login-pass" type="password" />
    <div style="margin-top:10px;display:flex;gap:8px;justify-content:flex-end"><button class="btn ghost" id="login-close">Close</button><button class="btn" id="login-submit">Login</button></div>
    <div style="margin-top:10px" class="small muted">Don't have an account? <a href="#" id="show-register">Register</a></div>
  `);
  $('#login-close').onclick = closeModal;
  $('#login-submit').onclick = async ()=>{
    try{ await api.login({email:$('#login-email').value, password:$('#login-pass').value}); closeModal(); render(); alert('Logged in'); }catch(e){ alert(e); }
  };
  $('#show-register').onclick = (ev)=>{ ev.preventDefault(); closeModal(); showRegister(); };
}

function showRegister(){
  showModal(`<h3>Register</h3>
    <label>Name</label><input id="reg-name" />
    <label>Email</label><input id="reg-email" />
    <label>Password</label><input id="reg-pass" type="password" />
    <div style="margin-top:10px;display:flex;gap:8px;justify-content:flex-end"><button class="btn ghost" id="reg-close">Close</button><button class="btn" id="reg-submit">Register</button></div>
  `);
  $('#reg-close').onclick = closeModal;
  $('#reg-submit').onclick = async ()=>{
    try{ await api.register({name: $('#reg-name').value, email: $('#reg-email').value, password: $('#reg-pass').value}); closeModal(); render(); alert('Registered — please login'); }catch(e){ alert(e); }
  };
}


document.getElementById('btn-refresh').onclick = ()=>render();
document.getElementById('btn-new-booking').onclick = ()=>{ const user = api.getCurrentUser(); if(!user) return showLogin(); routeTo('areas'); setTimeout(()=>{ const firstArea = loadState().areas[0]; if(firstArea) renderAreaDetail(firstArea.id); }, 80); };
document.getElementById('btn-sim-email').onclick = ()=>{ log('system','Simulated email test'); render(); alert('Simulated email logged'); };

window.addEventListener('hashchange', ()=>render());
setupRealtime(()=>{ /* on event */ });


ensureInit();
render();
