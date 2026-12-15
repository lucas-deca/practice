// Ontario DECA Practice. Accounts and test history are stored in the school's Supabase project.
(function () {
  'use strict'
  var MINUTES = 70, IDLE_MS = 3 * 60000
  var act = Date.now(), lastTick = Date.now()
  var IDX = window.DECA_INDEX
  var LS = 'decaweb.v1', CFG = window.DECA_CFG, SB = 'decaweb.session'
  var $ = function (s) { return document.querySelector(s) }
  var main = $('#main'), bar = $('#bar'), topright = $('#topright')
  var st = load()
  var timerId = null, loaded = {}, test = null, popping = false
  function mark(v, id) { if (!popping) history.pushState({ v: v, id: id }, '') }
  window.addEventListener('popstate', function (ev) {
    var s = ev.state || { v: 'list' }; popping = true
    try {
      if (s.v === 'instr' && examById(s.id)) instructions(examById(s.id))
      else if (s.v === 'results' && st.results[s.id]) results(st.results[s.id])
      else if (s.v === 'login') showLogin()
      else if (s.v === 'account') showAccount()
      else if (s.v === 'study') showStudy()
      else if (s.v === 'pi' && s.id) showPI(s.id)
      else if (s.v === 'cases') showCases()
      else if (s.v === 'case' && s.id) showCase(s.id)
      else if (s.v === 'round') { RD.st = null; showRound() }
      else if (s.v === 'admin' && st.user && st.user.admin) showAdmin()
      else showList()
    } finally { popping = false }
  })

  function load() {
    try { var s = JSON.parse(localStorage.getItem(LS)); if (s) return s } catch (e) {}
    return { user: { name: '', school: '' }, results: {}, hist: [], pending: [], active: null, study: false, drills: [], cards: {} }
  }
  function save() { try { localStorage.setItem(LS, JSON.stringify(st)) } catch (e) {} }
  // ---------- server ----------
  function sess() { try { return JSON.parse(localStorage.getItem(SB)) } catch (e) { return null } }
  function setSess(x) { try { x ? localStorage.setItem(SB, JSON.stringify(x)) : localStorage.removeItem(SB) } catch (e) {} }
  function tokenReq(q, body) {
    return fetch(CFG.url + '/auth/v1/token?grant_type=' + q, { method: 'POST', headers: { apikey: CFG.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) {
      return r.json().then(function (j) { if (!r.ok || !j.access_token) throw { auth: true, msg: j.error_description || j.msg || 'Login failed' }; return j })
    })
  }
  function keep(j) { var x = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 3600), uid: j.user && j.user.id || (sess() || {}).uid }; setSess(x); return x }
  function token() {
    var x = sess(); if (!x) return Promise.reject({ auth: true, msg: 'Not signed in' })
    if (x.expires_at - 60 > Date.now() / 1000) return Promise.resolve(x.access_token)
    return tokenReq('refresh_token', { refresh_token: x.refresh_token }).then(function (j) { return keep(j).access_token })
  }
  function rest(path, method, body) {
    return token().then(function (t) {
      return fetch(CFG.url + '/rest/v1/' + path, { method: method || 'GET', headers: { apikey: CFG.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: body ? JSON.stringify(body) : undefined }).then(function (r) {
        if (!r.ok) return r.text().then(function (m) { throw { msg: m } })
        return method === 'POST' ? null : r.json()
      })
    })
  }
  function rpc(name, body) {
    return token().then(function (t) {
      return fetch(CFG.url + '/rest/v1/rpc/' + name, { method: 'POST', headers: { apikey: CFG.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(function (r) {
        return r.text().then(function (m) {
          if (!r.ok) { var msg = m; try { msg = JSON.parse(m).message || m } catch (e) {} throw { msg: msg } }
          return m ? JSON.parse(m) : null
        })
      })
    })
  }
  var progT = null
  function syncProgress() {
    clearTimeout(progT)
    if (test.drill) return
    var rec = { exam_id: test.id, name: test.name, answered: test.ans.filter(function (x) { return x != null }).length, total: test.rows.length, updated_at: new Date().toISOString() }
    progT = setTimeout(function () {
      token().then(function (t) { return fetch(CFG.url + '/rest/v1/progress?on_conflict=user_id,exam_id', { method: 'POST', headers: { apikey: CFG.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rec) }) }).catch(function () {})
    }, 1200)
  }
  function pushActive() {
    var a = st.active; if (!a || !a.rows || a.drill) return
    var n = a.ans.filter(function (x) { return x != null }).length; if (!n) return
    return token().then(function (t) { return fetch(CFG.url + '/rest/v1/progress?on_conflict=user_id,exam_id', { method: 'POST', headers: { apikey: CFG.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ exam_id: a.id, name: a.name, answered: n, total: a.rows.length, updated_at: new Date().toISOString() }) }) }).catch(function () {})
  }
  function clearProgress(id) {
    clearTimeout(progT); var x = sess(); if (!x || !id || /^drill:/.test(id)) return
    token().then(function (t) { return fetch(CFG.url + '/rest/v1/progress?exam_id=eq.' + encodeURIComponent(id) + '&user_id=eq.' + x.uid, { method: 'DELETE', headers: { apikey: CFG.key, Authorization: 'Bearer ' + t } }) }).catch(function () {})
  }
  function useAccount(uid) { LS = 'decaweb.u.' + uid; st = load() }
  function indexAttempts() {
    st.results = {}
    ;(st.hist || []).forEach(function (a) {
      var ex = IDX.exams.filter(function (e) { return e.name === a.name })[0] || examById(a.exam_id)
      if (ex) st.results[ex.id] = { id: ex.id, name: ex.name, ts: a.ts, score: a.score, total: a.total, ans: a.ans }
    })
  }
  function flushPending() {
    var p = st.pending || []; if (!p.length) return Promise.resolve()
    st.pending = []; save()
    return p.reduce(function (pr, rec) { return pr.then(function () { return rest('attempts', 'POST', rec).catch(function () { st.pending.push(rec); save() }) }) }, Promise.resolve())
  }
  function syncAll() {
    var x = sess(); if (!x) return Promise.reject({ auth: true })
    useAccount(x.uid)
    return rest('profiles?select=name,school,student_id,is_admin,event&id=eq.' + x.uid).then(function (p) { if (p[0]) st.user = { name: p[0].name, school: p[0].school, sid: p[0].student_id, admin: !!p[0].is_admin, event: p[0].event || null } }).then(flushPending).then(pushActive).then(function () {
      return rest('attempts?select=id,exam_id,name,cluster,score,total,seconds,ans,items,taken_at&user_id=eq.' + x.uid + '&order=taken_at.desc&limit=300')
    }).then(function (rows) {
      st.hist = rows.reverse().map(function (a) { return { id: a.id, exam_id: a.exam_id, name: a.name, cluster: a.cluster, score: a.score, total: a.total, ans: a.ans, items: a.items, ts: Date.parse(a.taken_at), secs: a.seconds } })
      indexAttempts(); save()
    })
  }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') }
  function h(html) { main.innerHTML = html; window.scrollTo(0, 0) }
  function setBar(t, c) { bar.textContent = t; document.body.className = c || (t === 'Your Information and Test Selection' ? 'list' : ''); var lg = $('#leg'); if (!lg) { lg = document.createElement('div'); lg.id = 'leg'; bar.parentNode.insertBefore(lg, bar.nextSibling) } lg.innerHTML = ''; var li = $('#logoimg'); if (li) li.src = c === 'test' ? 'logo2.png' : 'logo.png' }
  var L = 'ABCDE'

  // ---------- data ----------
  function loadFile(file) {
    if (loaded[file]) return loaded[file]
    loaded[file] = new Promise(function (ok, bad) {
      var s = document.createElement('script')
      s.src = file; s.onload = ok; s.onerror = function () { bad(new Error('Could not load ' + file + ' (keep the data folder next to index.html)')) }
      document.head.appendChild(s)
    })
    return loaded[file]
  }
  function rowsOf(id) { return window.DECA_DATA && window.DECA_DATA[id] }
  function examById(id) { return IDX.exams.filter(function (e) { return e.id === id })[0] }
  function files(list) { var f = {}; list.forEach(function (e) { f[e.file] = 1 }); return Object.keys(f) }

  function logout() { RD.st = null; CS.ev = undefined; CS.prac = null; CS.facets = null; CS.partner = null; CS.asg = null; setSess(null); st = { user: { name: '', school: '' }, results: {}, hist: [], pending: [], active: null }; LS = 'decaweb.v1'; showLogin() }

  // ---------- sign-on ----------
  function showLogin() {
    clearInterval(timerId); test = null; topright.innerHTML = ''; bar.textContent = ''; var lg = $('#leg'); if (lg) lg.innerHTML = ''
    document.body.className = 'login'; mark('login')
    h('<div class="lg-title">Ontario DECA Practice</div><div class="lg-wrap"><div class="lg-card">' +
      '<img src="logo2.png" alt="DECA" class="lg-logo">' +
      '<p><b>Practice Portal now open for all Ontario DECA delegates!</b></p>' +
      '<p>This is just for you to <b>PRACTICE</b>! Use the portal to Practice as many times as you wish!</p>' +
      '<ul><li>100 questions, ' + MINUTES + ' minutes time limit per test</li><li>can write as many times as you like <b>ANY</b> of the exams</li><li>can write at home or at school - NO RESTRICTIONS!</li></ul>' +
      '<p>You will be able to see if your answer is correct after answering each question.</p>' +
      '<p class="lg-red"><b>The RED shaded questions were answered incorrectly.</b></p>' +
      '<p><b>PLEASE NOTE:</b></p><ul><li>Questions answered incorrectly have an asterisk (<span class="red">*</span>) to their left and are highlighted in <span class="red">RED</span>.</li><li>The correct answer(s) have a double asterisk (<b class="green">**</b>) to their right and are highlighted in <span class="green">GREEN</span>.</li></ul>' +
      '</div><div class="lg-form"><h2>Sign-On</h2><input id="lg_id" placeholder="Enter Student ID" autocomplete="off"><input id="lg_pw" type="password" placeholder="Enter Password" autocomplete="off">' +
      '<label class="lg-show"><input type="checkbox" id="lg_sp"> Show Password</label><button id="lg_go">Login</button><div id="lg_msg" class="lg-msg"></div></div></div>')
    $('#lg_sp').onchange = function (e) { $('#lg_pw').type = e.target.checked ? 'text' : 'password' }
    var go = function () {
      var id = $('#lg_id').value.trim(), pw = $('#lg_pw').value, m = $('#lg_msg')
      if (!id || !pw) { m.textContent = 'Enter your Student ID and password.'; return }
      m.style.color = '#fff'; m.textContent = 'Signing in...'; $('#lg_go').disabled = true
      var email = id.indexOf('@') >= 0 ? id.toLowerCase() : id.toLowerCase() + CFG.domain
      tokenReq('password', { email: email, password: pw }).then(function (j) { keep(j); return syncAll() }).then(showList).catch(function (e) {
        $('#lg_go').disabled = false; m.style.color = '#ff6b6b'
        m.textContent = e && e.auth ? 'Incorrect Student ID or password.' : 'Could not reach the server. Check your internet connection and try again.'; setSess(null)
      })
    }
    $('#lg_go').onclick = go
    main.querySelectorAll('.lg-form input').forEach(function (i) { i.onkeydown = function (e) { if (e.key === 'Enter') go() } })
  }

  // ---------- list ----------
  var clusterOpen = {}
  function showList() {
    clearInterval(timerId); test = null; topright.innerHTML = (st.user && st.user.admin ? '<button id="adm" class="logout" style="margin-right:8px">Admin</button>' : '') + '<button id="cases" class="logout" style="margin-right:8px">Practice Cases</button><button id="stud" class="logout" style="margin-right:8px">PI Study</button><button id="acct" class="logout" style="margin-right:8px">My Account</button><button id="lo" class="logout">Log Out</button>'; mark('list')
    setBar('Your Information and Test Selection')
    var u = st.user, clusters = {}
    IDX.exams.forEach(function (e) { (clusters[e.cluster] = clusters[e.cluster] || []).push(e) })
    var names = Object.keys(clusters).sort()
    var html = '<div class="box"><h3>Your Information</h3><div class="body info">' +
      '<div><b>Name</b>' + esc(u.name) + '<b>School</b>' + esc(u.school) + '</div></div></div>' +
      '<div class="note2"><b>NOTE:</b> Once you click on a link to select a test, you will be taken to an instruction page before the test starts</div>'
    var dueN = piStats().filter(function (p) { return p.due }).length
    html += '<div id="asg_banner"></div>'
    if (dueN) html += '<div class="note2" style="background:#e8f0fe;border-color:#c5d6f8;color:#1d3f8a"><b>PI Study:</b> ' + dueN + ' performance indicator' + (dueN === 1 ? ' is' : 's are') + ' due for review based on what you missed. <button id="stud2" class="bb">Start studying</button></div>'
    if (st.active) html += '<div class="note2" style="background:#fcf0cf;color:#6b5400;border-color:#f0e0a8">You have a test in progress: <b>' + esc(st.active.name) + '</b> <button id="resume">Resume</button> <button id="drop">Discard</button></div>'
    html += '<div class="box tl"><h3>Please select a test to take</h3><div class="body"><table class="tests">'
    names.forEach(function (c) {
      var list = clusters[c]
      html += '<tr><td class="cl" colspan="2"><a href="#" data-c="' + esc(c) + '">' + (clusterOpen[c] ? '&#9662; ' : '&#9656; ') + esc(c) + '</a></td></tr>'
      if (clusterOpen[c]) list.forEach(function (e) {
        var r = st.results[e.id]
        html += '<tr><td>' + esc(e.name) + (r ? ' <b>(Finished)</b>' : '') + '</td><td style="width:300px">' +
          (r ? '<button class="bb" data-e="' + e.id + '">Retake</button> <button data-r="' + e.id + '">Show Test Results</button>' : '<button data-e="' + e.id + '">Select</button>') + '</td></tr>'
      })
    })
    html += '</table></div></div>'
    h(html)
    $('#lo').onclick = logout
    $('#acct').onclick = showAccount
    $('#stud').onclick = showStudy
    $('#cases').onclick = function () { showCases('rec') }
    if ($('#stud2')) $('#stud2').onclick = showStudy
    if (uid()) rest('case_assignments?select=case_id,assigned_at&user_id=eq.' + uid()).then(function (A) {
      if (!A.length) return; return rest('case_practice?select=case_id,practiced_at&user_id=eq.' + uid() + '&practiced_at=not.is.null').then(function (P) {
        var done = {}; P.forEach(function (p) { done[p.case_id] = p.practiced_at }); var n = A.filter(function (a) { return !(done[a.case_id] && Date.parse(done[a.case_id]) >= Date.parse(a.assigned_at)) }).length, b = $('#asg_banner')
        if (n && b) { b.innerHTML = '<div class="note2" style="background:#fff4e5;border-color:#f5d0a0;color:#7a4a00"><b>Practice cases:</b> your advisor assigned you ' + n + ' case' + (n === 1 ? '' : 's') + '. <button id="asg_go" class="bb">Open</button></div>'; $('#asg_go').onclick = function () { showCases('rec') } }
      })
    }).catch(function () {})
    if (uid()) rest('rewards?select=id,won_at&claimed_at=is.null&user_id=eq.' + uid()).then(function (R) { var b = $('#asg_banner'); if (!R.length || !b) return; var d = document.createElement('div'); d.className = 'note2'; d.style.cssText = 'background:#fff7e0;border-color:#f3cf6b;color:#6b4b00'; d.innerHTML = '&#128640; <b>You won ' + (R.length === 1 ? 'a free Rockets candy' : R.length + ' free Rockets candies') + '!</b> You\'ll be given ' + (R.length === 1 ? 'it' : 'them') + ' at the next DECA meeting.'; b.appendChild(d) }).catch(function () {})
    if (uid()) rpc('round_current').then(function (r) { var b = $('#asg_banner'); if (!r || !b) return; var d = document.createElement('div'); d.className = 'note2'; d.style.cssText = 'background:#e8f0fe;border-color:#c5d6f8;color:#1d3f8a'; d.innerHTML = '<b>Practice round in progress</b> (' + esc(PHASE[r.phase]) + '). <button class="bb">Rejoin</button>'; d.querySelector('button').onclick = function () { rdSet(r); showRound() }; b.appendChild(d) }).catch(function () {})
    if (uid()) rpc('my_partner').then(function (p) { var n = p && p.incoming ? p.incoming.length : 0, b = $('#asg_banner'); if (!n || !b) return; var d = document.createElement('div'); d.className = 'note2'; d.style.cssText = 'background:#eefaf0;border-color:#bfe5c6;color:#1e5b2a'; d.innerHTML = '<b>Practice partner:</b> ' + esc(p.incoming[0].name) + (n > 1 ? ' and ' + (n - 1) + ' other' + (n > 2 ? 's' : '') : '') + ' asked to be your partner. <button class="bb">Answer</button>'; d.querySelector('button').onclick = function () { showCases('partner') }; b.appendChild(d) }).catch(function () {})
    if ($('#adm')) $('#adm').onclick = function () { showAdmin() }
    if (st.active) { $('#resume').onclick = resume; $('#drop').onclick = function () { clearProgress(st.active && st.active.id); st.active = null; save(); showList() } }
    main.querySelectorAll('[data-c]').forEach(function (a) { a.onclick = function (ev) { ev.preventDefault(); clusterOpen[a.dataset.c] = !clusterOpen[a.dataset.c]; var y = window.scrollY; showList(); window.scrollTo(0, y) } })
    main.querySelectorAll('[data-e]').forEach(function (b) { b.onclick = function () { instructions(examById(b.dataset.e)) } })
    main.querySelectorAll('[data-r]').forEach(function (b) { b.onclick = function () { results(st.results[b.dataset.r]) } })
  }

  // ---------- instructions ----------
  function instructions(e) {
    var mins = e.mins || MINUTES
    setBar(e.name); topright.innerHTML = ''; if (!e.mixed) mark('instr', e.id)
    h('<div class="box"><h3>' + (e.drill ? 'Quiz Instructions' : 'Test Instructions') + '</h3><div class="body">' + (e.drill ? 'This is a short study quiz (' + e.rows.length + ' questions). It is saved on this device only and does not count as an exam. ' : '') + 'You will have ' + mins + ' minutes to complete the test. The timer pauses if you are inactive for 3 minutes. If time runs out you can keep going, and the extra time is shown on your results.</div></div>' +
      '<div class="box" style="width:520px;max-width:100%;margin:12px auto"><h3>Start Test</h3><div class="body"><p style="text-align:center">Once you click on the START TEST button, the timer will be started!</p>' +
      '<div style="text-align:center"><button id="go" style="padding:8px 14px"><b>START TEST</b></button></div></div></div>' +
      '<p><a href="#" id="back">Back to Test List</a></p>')
    $('#back').onclick = function (ev) { ev.preventDefault(); showList() }
    $('#go').onclick = function () {
      var go = function (rows) { start(e, rows) }
      if (e.rows) go(e.rows)
      else loadFile(e.file).then(function () { go(rowsOf(e.id)) }, function (er) { alert(er.message) })
    }
  }

  // ---------- test ----------
  // ----- Rockets reward: 1 in 50 chance per answered exam question (rolled on the server) -----
  // ----- Rockets reward: cinematic chest opening (canvas particles + layered SVG chest) -----
  var rk3d = null
  function loadRk3d() { if (!rk3d) rk3d = import('./reward3d.js').catch(function (e) { rk3d = null; throw e }); return rk3d }
  // ----- win transition: the exam's own UI peels off and morphs into the treasure chest -----
  // target = screen rect where the 3D chest lands; onAssembled starts the 3D scene at that exact moment
  function rkMorph(target, onAssembled) {
    // if anything about the morph fails, never lose the reward: go straight to the chest
    var fired = false, go = function () { if (!fired) { fired = true; onAssembled() } }
    try { rkMorphRun(target, go) } catch (e) {
      try { var o = document.getElementById('rkm'); if (o) o.remove(); rkHidden.forEach(function (el) { el.style.visibility = '' }); rkHidden = [] } catch (x) {}
      go()
    }
  }
  var rkHidden = []   // exam elements hidden while their clones fly (always restored)
  function rkMorphRun(target, onAssembled) {
    var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches
    var W = innerWidth, H = innerHeight
    if (reduce || !document.body.animate || !examOn()) { onAssembled(); return }
    var R = target && target.w > 40 ? target : (function () { var w = Math.min(440, W * .7), h = w * .78; return { x: (W - w) / 2, y: H * .6 - h / 2, w: w, h: h } })()
    var pick = function (sel, root) { return [].slice.call((root || document).querySelectorAll(sel)).filter(function (e) { var r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4 && r.bottom > 0 && r.top < H && !e.closest('.adm-fab') }) }
    var q = pick('main .q')[0], opts = pick('main .opt'), timer = pick('.timer')[0], bar = pick('.bar')[0], legend = pick('.legend')[0], top = pick('.top')[0], navs = pick('main .navs')[0]
    var extras = pick('main .alertr, main .note, main .exp, .calcbtn, .top .logo').filter(function (e) { return e !== q && opts.indexOf(e) < 0 })
    var lidH = .44, bodyY = R.y + R.h * .42, bodyH = R.h * .58, k = Math.max(opts.length, 1)
    var wood = ['#7d4c27', '#6f4321', '#86532c', '#744624', '#7f4e29', '#6a3f1f'], iron = '#2f2c29', brass = '#b88a40'
    var plan = [], tilt = function () { return (Math.random() * 16 - 8).toFixed(1) + 'deg' }
    if (q) plan.push({ el: q, to: { x: R.x + R.w * .015, y: R.y, w: R.w * .97, h: R.h * lidH }, bg: '#6b4120', rad: '48% 48% 6px 6px / 92% 92% 6px 6px', z: 2, d: 230 })
    opts.forEach(function (o, i) { plan.push({ el: o, to: { x: R.x, y: bodyY + i * bodyH / k, w: R.w, h: bodyH / k - 2 }, bg: wood[i % wood.length], rad: '3px', z: 1, d: 90 + i * 55 }) })
    if (!opts.length && !q) plan.push({ el: null, to: { x: R.x, y: bodyY, w: R.w, h: bodyH }, bg: wood[0], rad: '4px', z: 1, d: 0 })
    if (bar) plan.push({ el: bar, to: { x: R.x - R.w * .012, y: R.y + R.h * .395, w: R.w * 1.024, h: R.h * .06 }, bg: iron, rad: '3px', z: 4, d: 0 })
    if (legend) plan.push({ el: legend, to: { x: R.x - R.w * .012, y: R.y + R.h * .94, w: R.w * 1.024, h: R.h * .06 }, bg: iron, rad: '3px', z: 4, d: 40 })
    if (top) plan.push({ el: top, to: { x: R.x + R.w * .21, y: R.y + R.h * .03, w: R.w * .07, h: R.h * .97 }, bg: iron, rad: '3px', z: 3, d: 20 })
    if (navs) plan.push({ el: navs, to: { x: R.x + R.w * .68, y: R.y + R.h * .03, w: R.w * .07, h: R.h * .97 }, bg: iron, rad: '3px', z: 3, d: 160 })
    if (timer) plan.push({ el: timer, to: { x: R.x + R.w * .44, y: R.y + R.h * .35, w: R.w * .12, h: R.h * .19 }, bg: brass, rad: '6px 6px 40% 40%', z: 6, d: 320 })
    extras.forEach(function (e, i) { plan.push({ el: e, to: { x: R.x + R.w * .5 - 4, y: R.y + R.h * .44, w: 8, h: 8 }, bg: brass, rad: '50%', z: 5, d: 60 + i * 30, vanish: true }) })

    var ov = document.createElement('div'); ov.className = 'rkm'; ov.id = 'rkm'
    ov.style.transformOrigin = (R.x + R.w / 2) + 'px ' + (R.y + R.h) + 'px'
    var cg = document.createElement('div'); cg.className = 'rkm-cg'
    cg.innerHTML = '<span>You found a hidden reward</span><b>Congratulations!</b>'
    cg.style.top = Math.max(H * .06, R.y - Math.min(170, H * .22)) + 'px'
    document.body.appendChild(ov); ov.appendChild(cg)
    var hidden = rkHidden = [], DUR = 950
    plan.forEach(function (p) {
      var r = p.el ? p.el.getBoundingClientRect() : { left: R.x + R.w / 2, top: H, width: 10, height: 10 }
      var cs = p.el ? getComputedStyle(p.el) : null
      var bg0 = cs && cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' ? cs.backgroundColor : 'rgba(255, 255, 255, 0)'
      var piece = document.createElement('div'); piece.className = 'rkm-p'; piece.style.zIndex = p.z
      piece.style.left = r.left + 'px'; piece.style.top = r.top + 'px'; piece.style.width = r.width + 'px'; piece.style.height = r.height + 'px'
      if (p.el) { var c = p.el.cloneNode(true); c.removeAttribute('id'); c.querySelectorAll('[id]').forEach(function (n) { n.removeAttribute('id') }); c.querySelectorAll('input').forEach(function (n) { n.name = '' })
        var inner = document.createElement('div'); inner.className = 'rkm-in'; inner.style.width = r.width + 'px'; inner.appendChild(c); piece.appendChild(inner)
        c.style.margin = '0'; c.style.position = 'static'
        inner.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR * .42, delay: p.d, easing: 'ease-in', fill: 'forwards' })
        p.el.style.visibility = 'hidden'; hidden.push(p.el) }
      ov.appendChild(piece)
      var mid = { offset: .5, left: (r.left + (p.to.x - r.left) * .45) + 'px', top: (r.top + (p.to.y - r.top) * .45 - 26) + 'px', width: (r.width + (p.to.w - r.width) * .55) + 'px', height: (r.height + (p.to.h - r.height) * .55) + 'px', transform: 'rotate(' + tilt() + ') scale(.97)', backgroundColor: p.bg, borderRadius: p.rad, boxShadow: '0 18px 40px rgba(0,0,0,.35)' }
      piece.animate([
        { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', transform: 'none', backgroundColor: bg0, borderRadius: cs ? cs.borderRadius : '0px', boxShadow: '0 0 0 rgba(0,0,0,0)' },
        mid,
        { left: p.to.x + 'px', top: p.to.y + 'px', width: p.to.w + 'px', height: p.to.h + 'px', transform: 'none', backgroundColor: p.bg, borderRadius: p.rad, boxShadow: 'inset 0 -3px 0 rgba(0,0,0,.35), inset 0 2px 0 rgba(255,225,180,.16), 0 6px 18px rgba(0,0,0,.4)', opacity: p.vanish ? 0 : 1 }
      ], { duration: DUR, delay: p.d, easing: 'cubic-bezier(.7,0,.22,1)', fill: 'forwards' })
    })
    ov.animate([{ backgroundColor: 'rgba(4,3,2,0)' }, { backgroundColor: 'rgba(4,3,2,1)' }], { duration: 900, delay: 120, easing: 'ease-in', fill: 'forwards' })
    var assembled = DUR + 340
    setTimeout(function () { cg.classList.add('on') }, 650)
    setTimeout(function () {
      ov.classList.add('done')
      ov.animate([{ transform: 'scale(1.045, .96)' }, { transform: 'scale(.985, 1.02)' }, { transform: 'none' }], { duration: 300, easing: 'ease-out' })   // the "thunk" as it lands
      try { onAssembled() } catch (e) {}
      // the real chest is now underneath at the same spot: dissolve the UI pieces into it
      setTimeout(function () { ov.querySelectorAll('.rkm-p').forEach(function (p) { p.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: 'ease-out', fill: 'forwards' }) }); ov.animate([{ backgroundColor: 'rgba(4,3,2,1)' }, { backgroundColor: 'rgba(4,3,2,0)' }], { duration: 380, fill: 'forwards' }) }, 120)
      setTimeout(function () { cg.classList.add('out') }, 1500)
      setTimeout(function () { ov.remove(); hidden.forEach(function (e) { e.style.visibility = '' }); rkHidden = [] }, 2400)
    }, assembled)
  }
  var rk3d = null
  function loadRk3d() { if (!rk3d) rk3d = import('./reward3d.js').catch(function (e) { rk3d = null; throw e }); return rk3d }
  // 3D chest (three.js + shaders); falls back to the 2D version if the module, the CDN or WebGL is unavailable
  function rocketWin(preview) {
    if (document.getElementById('rk') || document.getElementById('rkm')) return
    var done = false, fb = function () { if (done) return; done = true; rkMorph(null, function () { rocketWin2D(preview, true) }) }
    var to = setTimeout(fb, 6000)
    try {
      loadRk3d().then(function (m) {
        if (done) return; clearTimeout(to); done = true
        var r = null; try { r = m.chestRect ? m.chestRect() : null } catch (e) {}
        rkMorph(r, function () { try { m.play({ preview: !!preview, startAt: m.LAND_AT }) } catch (e) { var x = document.getElementById('rk'); if (x) x.remove(); rocketWin2D(preview, true) } })
      }, function () { clearTimeout(to); fb() })
    } catch (e) { clearTimeout(to); fb() }
  }
  var ROCKETS_IMG = 'data:image/webp;base64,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'
  function rocketWin2D(preview, morphed) {
    if (document.getElementById('rk')) return
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    var gold = '<linearGradient id="rkG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6b6966"/><stop offset=".4" stop-color="#3e3c3a"/><stop offset="1" stop-color="#1e1d1c"/></linearGradient>'
    var wood = '<linearGradient id="rkW" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8a5a32"/><stop offset=".55" stop-color="#5e3a1d"/><stop offset="1" stop-color="#3a220f"/></linearGradient>'
    var rivets = function (y) { var r = ''; for (var x = 40; x <= 360; x += 40) r += '<circle cx="' + x + '" cy="' + y + '" r="3.2" fill="url(#rkG)" stroke="#5c3d0b" stroke-width=".8"/>'; return r }
    var body = '<svg viewBox="0 0 400 230" class="rk-body"><defs>' + gold + wood + '</defs>' +
      '<rect x="8" y="0" width="384" height="222" rx="10" fill="url(#rkW)" stroke="#1c0f05" stroke-width="3"/>' +
      [80, 160, 240, 320].map(function (x) { return '<line x1="' + x + '" y1="14" x2="' + x + '" y2="208" stroke="#2a1608" stroke-width="2" opacity=".55"/><line x1="' + (x + 2) + '" y1="14" x2="' + (x + 2) + '" y2="208" stroke="#a8763f" stroke-width="1" opacity=".35"/>' }).join('') +
      '<rect x="8" y="0" width="384" height="20" fill="url(#rkG)" stroke="#5c3d0b" stroke-width="1.5"/><rect x="8" y="200" width="384" height="22" rx="6" fill="url(#rkG)" stroke="#5c3d0b" stroke-width="1.5"/>' +
      '<rect x="8" y="0" width="26" height="222" rx="6" fill="url(#rkG)" stroke="#5c3d0b" stroke-width="1.5"/><rect x="366" y="0" width="26" height="222" rx="6" fill="url(#rkG)" stroke="#5c3d0b" stroke-width="1.5"/>' +
      rivets(10) + rivets(211) +
      '<path d="M170 20 h60 v58 a30 30 0 0 1 -60 0 z" fill="url(#rkG)" stroke="#5c3d0b" stroke-width="2"/><circle cx="200" cy="62" r="8" fill="#1a1205"/><path d="M196 66 h8 l3 20 h-14 z" fill="#1a1205"/></svg>'
    var lid = '<svg viewBox="0 0 400 150" class="rk-lid"><defs>' + gold + wood + '</defs>' +
      '<path d="M8 150 V70 C8 22 80 4 200 4 C320 4 392 22 392 70 V150 Z" fill="url(#rkW)" stroke="#1c0f05" stroke-width="3"/>' +
      '<path d="M8 150 V70 C8 22 80 4 200 4 C320 4 392 22 392 70 V150" fill="none" stroke="url(#rkG)" stroke-width="16"/>' +
      '<rect x="8" y="132" width="384" height="18" fill="url(#rkG)" stroke="#5c3d0b" stroke-width="1.5"/>' +
      rivets(141) + '</svg>'
    var d = document.createElement('div'); d.id = 'rk'; d.className = 'rk' + (reduce ? ' still' : '')
    d.innerHTML = '<canvas class="rk-cv"></canvas><div class="rk-bar t"></div><div class="rk-bar b"></div>' +
      (reduce || morphed ? '' : '<div class="rk-congrats"><span class="rk-cg-k">You found a hidden reward</span><b>Congratulations!</b><i class="rk-cg-line"></i></div>') +
      '<div class="rk-stage"><div class="rk-rays"></div><div class="rk-beam"></div><div class="rk-chest"><div class="rk-shadow"></div><div class="rk-cbox"><div class="rk-glow"></div><div class="rk-lidw">' + lid + '</div>' + body + '</div></div></div>' +
      '<div class="rk-flash"></div><div class="rk-title"><span class="rk-kick">Reward unlocked</span><h2>Rockets Candy</h2>' +
      '<p>You\'ll be given a free Rockets candy at the next DECA meeting.</p>' + (preview ? '<p class="rk-prev">Admin preview: nothing is awarded or saved.</p>' : '') +
      '</div><button class="rk-go">Continue exam</button>'
    document.body.appendChild(d)
    var stop = false, close = function () { stop = true; d.classList.add('out'); setTimeout(function () { d.remove() }, 450) }
    d.querySelector('.rk-go').onclick = close
    var spr = null
    // one official Rockets roll rises out of the chest
    var hero = document.createElement('img'); hero.className = 'rk-hero'; hero.alt = 'Rockets candy'; hero.src = ROCKETS_IMG; d.querySelector('.rk-stage').appendChild(hero)
    var cv = d.querySelector('canvas'), cx = cv.getContext && cv.getContext('2d')
    if (reduce || !cx) { d.classList.add('open', 'titled'); return }
    var dpr = Math.min(2, window.devicePixelRatio || 1), W, H
    var fit = function () { W = cv.width = innerWidth * dpr; H = cv.height = innerHeight * dpr; cv.style.width = innerWidth + 'px'; cv.style.height = innerHeight + 'px' }; fit()
    var at = function (ms, cls) { setTimeout(function () { if (!stop) d.classList.add(cls) }, ms) }
    at(60, 'in'); at(250, 'drop'); at(1030, 'landed'); at(1250, 'rattle'); at(2050, 'open'); at(2150, 'shake'); at(2900, 'titled')
    var P = [], S = [], pastel = ['#f9a8d4', '#c4b5fd', '#86efac', '#fde68a', '#fdba74', '#93c5fd', '#fbcfe8', '#a5f3fc']
    var mouth = function () { var r = d.querySelector('.rk-chest').getBoundingClientRect(); return { x: (r.left + r.width / 2) * dpr, y: (r.top + r.height * .36) * dpr, w: r.width * dpr } }
    var burst = function (n, power) {
      var m = mouth()
      for (var i = 0; i < n; i++) {
        var a = -Math.PI / 2 + (Math.random() - .5) * 1.5, sp = (power * (0.55 + Math.random() * .6)) * dpr, z = .65 + Math.random() * .8
        if (n < 0) P.push({ x: m.x + (Math.random() - .5) * m.w * .35, y: m.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: Math.random() * 6.28, vr: (Math.random() - .5) * .35, z: z,
          c: [0, 1, 2, 3, 4].map(function () { return pastel[Math.random() * pastel.length | 0] }) })
      }
      for (var k = 0; k < n * 3; k++) { var b = -Math.PI / 2 + (Math.random() - .5) * 2.2, v = (power * (.4 + Math.random())) * dpr; S.push({ x: m.x, y: m.y, vx: Math.cos(b) * v, vy: Math.sin(b) * v, l: 1, s: (1 + Math.random() * 2.2) * dpr }) }
    }
    setTimeout(function () { if (!stop) burst(64, 25) }, 2080)
    setTimeout(function () { if (!stop) burst(28, 19) }, 2420)
    setTimeout(function () { if (!stop) burst(16, 15) }, 2800)
    var roll = function (p) {
      var L = 50 * p.z * dpr, T = 15 * p.z * dpr, seg = L / 5
      cx.save(); cx.translate(p.x, p.y); cx.rotate(p.r)
      if (spr) { var sw = 64 * p.z * dpr, sh = sw * spr.height / spr.width; cx.drawImage(spr, -sw / 2, -sh / 2, sw, sh); cx.restore(); return }
      cx.fillStyle = 'rgba(255,255,255,.55)'
      ;[-1, 1].forEach(function (sgn) { cx.beginPath(); cx.moveTo(sgn * L / 2, 0); cx.lineTo(sgn * (L / 2 + T * .8), -T * .62); cx.lineTo(sgn * (L / 2 + T * .55), 0); cx.lineTo(sgn * (L / 2 + T * .8), T * .62); cx.closePath(); cx.fill() })
      for (var i = 0; i < 5; i++) { cx.fillStyle = p.c[i]; cx.fillRect(-L / 2 + i * seg, -T / 2, seg + .5, T) }
      cx.fillStyle = 'rgba(0,0,0,.14)'; for (var j = 1; j < 5; j++) cx.fillRect(-L / 2 + j * seg - .6 * dpr, -T / 2, 1.2 * dpr, T)
      var g = cx.createLinearGradient(0, -T / 2, 0, T / 2); g.addColorStop(0, 'rgba(255,255,255,.75)'); g.addColorStop(.35, 'rgba(255,255,255,.08)'); g.addColorStop(1, 'rgba(0,0,0,.18)')
      cx.fillStyle = g; cx.fillRect(-L / 2, -T / 2, L, T)
      cx.strokeStyle = 'rgba(255,255,255,.6)'; cx.lineWidth = 1 * dpr; cx.strokeRect(-L / 2, -T / 2, L, T)
      cx.restore()
    }
    var last = performance.now()
    var frame = function (now) {
      if (stop) return
      var dt = Math.min(2, (now - last) / 16.7); last = now
      cx.clearRect(0, 0, W, H)
      cx.globalCompositeOperation = 'lighter'
      for (var i = S.length - 1; i >= 0; i--) { var s = S[i]; s.vx *= .985; s.vy = s.vy * .985 + .18 * dpr * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.l -= .012 * dt; if (s.l <= 0) { S.splice(i, 1); continue }
        cx.fillStyle = 'rgba(255,' + (190 + 60 * s.l | 0) + ',' + (90 * s.l | 0) + ',' + s.l + ')'; cx.beginPath(); cx.arc(s.x, s.y, s.s, 0, 6.28); cx.fill() }
      cx.globalCompositeOperation = 'source-over'
      P.sort(function (a, b) { return a.z - b.z })
      for (var k = P.length - 1; k >= 0; k--) { var p = P[k]; p.vx *= .992; p.vy += .42 * dpr * dt * p.z; p.x += p.vx * dt; p.y += p.vy * dt; p.r += p.vr * dt; if (p.y > H + 120 * dpr) { P.splice(k, 1); continue } }
      P.forEach(roll)
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    addEventListener('resize', fit)
  }
  function rewardRoll(qid, sig) {
    if (!test || test.drill || !uid()) return
    rpc('reward_roll', { p_exam: String(test.id), p_qid: String(qid), p_sig: sig || null }).then(function (x) { if (x && x.won) rocketWin() }, function () {})
  }
  // ----- exam integrity: no copying, and leaving the exam window is recorded -----
  function examOn() { return !!test && /\btest\b/.test(document.body.className) }
  ;['copy', 'cut', 'contextmenu', 'selectstart', 'dragstart'].forEach(function (t) {
    document.addEventListener(t, function (e) { if ((examOn() || document.body.classList.contains('nocopy')) && !/INPUT|TEXTAREA/.test((e.target || {}).tagName || '')) e.preventDefault() })
  })
  document.addEventListener('keydown', function (e) {
    if (!(examOn() || document.body.classList.contains('nocopy')) || !(e.ctrlKey || e.metaKey)) return
    if (/^[acxpsu]$/i.test(e.key)) e.preventDefault()
  }, true)
  // the unanswered question on screen right now (for the look-up pattern: leave the tab, come back, answer within seconds)
  function openQ() { if (!examOn() || !test.rows || !test.rows[test.cur] || test.ans[test.cur] != null || !main.querySelector('input[name=o]')) return null; return String(test.rows[test.cur][0]) }
  window.addEventListener('blur', function () {
    if (examOn() && !test.awayAt) { test.awayAt = Date.now(); test.away = (test.away || 0) + 1; if (st.active) { st.active.away = test.away; save() } }
    var q = examOn() && openQ(); if (q) { test.qa = test.qa || {}; var o = test.qa[q] = test.qa[q] || { away: 0 }; o.away++; o.back = null }
  })
  window.addEventListener('focus', function () {
    if (!test || !test.awayAt) return
    test.awaySecs = (test.awaySecs || 0) + Math.round((Date.now() - test.awayAt) / 1000); test.awayAt = null
    var q = openQ(); if (q && test.qa && test.qa[q]) test.qa[q].back = Date.now()
    if (st.active) { st.active.awaySecs = test.awaySecs; save() }
    // leaving the exam window is recorded silently (admins see it in the flags); students aren't told
  })

  function start(e, rows) {
    test = { id: e.id, name: e.name, rows: rows, ans: rows.map(function () { return null }), cur: 0, max: 0, used: 0, study: false, mixed: !!e.mixed, drill: !!e.drill, mins: e.mins, away: 0, awaySecs: 0 }
    if (!e.drill && uid()) rpc('exam_start', { p_exam: String(e.id), p_total: rows.length }).catch(function () {})
    // load and build the 3D reward in the background while the student works, so if they win it plays smoothly the first time
    if (!e.drill) setTimeout(function () { try { loadRk3d().then(function (m) { if (m.prepare) return m.prepare() }).catch(function () {}) } catch (x) {} }, 2500)
    persist(); runTest()
  }
  function persist() { st.active = { id: test.id, name: test.name, rows: test.rows, ans: test.ans, cur: test.cur, max: test.max, left: test.left, used: test.used, study: test.study, mixed: test.mixed, drill: test.drill, mins: test.mins, away: test.away || 0, awaySecs: test.awaySecs || 0, lookups: test.lookups || 0 }; save(); syncProgress() }
  function resume() { var a = st.active; test = { id: a.id, name: a.name, rows: a.rows, ans: a.ans, cur: a.cur, max: a.max || a.cur, left: a.left || {}, used: a.used != null ? a.used : Math.min(MINUTES * 60000 * 0.9, MINUTES * 60000 - Math.max(0, (a.endAt || 0) - Date.now())), study: a.study, mixed: a.mixed, drill: a.drill, mins: a.mins, away: a.away || 0, awaySecs: a.awaySecs || 0, lookups: a.lookups || 0 }; runTest() }
  function lim(t) { return (t && t.mins) || MINUTES }
  function fmt(ms) { var s = Math.max(0, Math.round(ms / 1000)); return [Math.floor(s / 3600), Math.floor(s % 3600 / 60), s % 60].map(function (x) { return (x < 10 ? '0' : '') + x }).join(':') }
  function acct() { if (!test) return; var now = Date.now(), to = Math.min(now, act + IDLE_MS); if (to > lastTick) test.used = (test.used || 0) + (to - lastTick); lastTick = now }
  function saveUsed() { if (test && st.active) { acct(); st.active.used = test.used; save() } }
  ;['mousedown', 'mousemove', 'keydown', 'touchstart', 'scroll', 'click'].forEach(function (ev) { window.addEventListener(ev, function () { if (test) { acct(); act = Date.now() } }, { passive: true }) })
  window.addEventListener('pagehide', saveUsed)
  document.addEventListener('visibilitychange', function () { if (document.hidden) saveUsed() })
  function runTest() {
    setBar(test.name, 'test')
    var u = st.user.name.split(/\s+/), who = u.length > 1 ? u[u.length - 1] + ', ' + u.slice(0, -1).join(' ') : u[0]
    bar.innerHTML = '<button id="calcb" class="calcbtn" title="Calculator"><img src="calc.png" alt="calculator"></button><div class="bt">' + esc(test.name) + '<small>' + esc(who) + ' at ' + esc(st.user.school.replace(/\s*\(ON\)$/, '')) + '</small></div><img class="wifi" src="wifi.png" alt="">'
    $('#leg').innerHTML = legend()
    if (st.user && st.user.admin) {
      var ap = document.createElement('div'); ap.className = 'adm-fab'
      ap.innerHTML = '<button class="adm-fab-b" title="Admin tools">Admin</button><div class="adm-fab-p" hidden><b>Admin tools</b><button id="adm_rk">Play rocket animation</button><small>Preview only: no candy is awarded and nothing is saved. Students never see this panel.</small></div>'
      $('#leg').appendChild(ap)
      ap.querySelector('.adm-fab-b').onclick = function () { var p = ap.querySelector('.adm-fab-p'); p.hidden = !p.hidden }
      ap.querySelector('#adm_rk').onclick = function () { ap.querySelector('.adm-fab-p').hidden = true; rocketWin(true) }
    }
    topright.innerHTML = '<button id="minb" class="minb">-</button><div class="timer" id="timerbox"><span id="tm"></span><small id="tmlab">Time Remaining</small></div>'
    $('#minb').onclick = function () { var t = $('#timerbox'); t.style.visibility = t.style.visibility === 'hidden' ? 'visible' : 'hidden' }
    $('#calcb').onclick = toggleCalc
    act = lastTick = Date.now()
    var n = 0
    var tick = function () {
      acct(); var rem = lim(test) * 60000 - test.used, tm = $('#tm'), lb = $('#tmlab')
      if (rem >= 0) { tm.textContent = fmt(rem); tm.classList.remove('over'); lb.textContent = 'Time Remaining' } else { tm.textContent = '+' + fmt(-rem); tm.classList.add('over'); lb.textContent = 'Over time' }
      if (++n % 10 === 0) saveUsed()
    }
    clearInterval(timerId); timerId = setInterval(tick, 1000); tick()
    question()
  }
  function legend() {
    return '<div class="legend"><div>Question has NOT been answered.<br><span class="dot n"></span></div><div>Answer has NOT been saved.<br><span class="dot u"></span></div><div>Answer HAS been saved.<br><span class="dot s"></span></div></div>'
  }
  function alertBox(extra) {
    return '<div class="alertr" id="alr"><span class="cls" id="alx">&times;</span><b>PLEASE NOTE:</b><ul><li>You may Not leave this page until the test Is complete. Doing so will submit your test.</li>' + (extra ? '<li>Unanswered questions have an asterisk (?) to their left and are highlighted in DARK RED.</li>' : '') + '</ul></div>'
  }
  function wireAlert() { var x = $('#alx'); if (x) x.onclick = function () { $('#alr').style.display = 'none' } }
  function qBlock(r, u, num, locked, skipped) {
    var bad = u != null && u !== r[3], done = u != null
    return '<div class="q' + (bad ? ' red' : '') + (skipped ? ' skip' : '') + '"><span class="dot ' + (done ? 's' : 'n') + '"></span>' + (bad ? '<span class="star">*</span> ' : skipped ? '? ' : '<span class="star"></span> ') + num + ' ' + esc(r[1]) + '</div>' +
      r[2].map(function (o, j) {
        var cls = done ? (j === r[3] ? ' green' : (j === u ? ' red' : '')) : ''
        return '<div class="opt' + cls + (skipped ? ' skip' : '') + '"><label><input type="radio" name="o" value="' + j + '"' + (j === u ? ' checked' : '') + (locked ? ' onclick="return false"' : '') + '>' + L[j] + '. ' + esc(o) + '</label>' + (done && j === r[3] ? '<span style="margin-left:40px"><b>**</b></span>' : '') + '</div>'
      }).join('') + (done ? expHtml(r) : '')
  }
  function question(keep) {
    var r = test.rows[test.cur], a = test.ans[test.cur], n = test.rows.length
    if (a == null && !test.drill) { test.seen = test.seen || {}; if (!test.seen[r[0]]) { test.seen[r[0]] = Date.now(); if (uid()) rpc('reward_seen', { p_qid: String(r[0]) }).catch(function () {}) } }
    var back = false
    for (var k = 0; k <= test.max; k++) if (k !== test.cur && test.ans[k] == null) back = true
    var html = alertBox(true) +
      '<div class="navs">' + (back ? '<button id="prevu" style="left:14%">&lt;&lt; Previous Unanswered</button>' : '') + (test.cur > 0 ? '<button id="prev" style="left:5%">&lt;&lt; Prev</button>' : '') + '<button id="next" style="left:35.2%">Next &gt;&gt;</button>' + (back ? '<button id="nextu" style="left:47.8%">Next Unanswered &gt;&gt;</button>' : '') + '</div>' +
      '<div class="note"><b>PLEASE NOTE:</b><ul><li>Questions answered incorrectly have an asterisk (<span class="red">*</span>) to their left and are highlighted in <span class="red">RED</span>.</li><li>The correct answer(s) have a double asterisk (<span class="green">**</span>) to their right and are highlighted in <span class="green">GREEN</span>.</li></ul></div>' +
      qBlock(r, a, (test.cur + 1) + '.', a != null, a == null && !!(test.left && test.left[test.cur]))
    if (keep) { var y = window.scrollY; main.innerHTML = html; window.scrollTo(0, y) } else h(html)
    wireAlert()
    if ($('#prev')) $('#prev').onclick = function () { go(test.cur - 1) }
    $('#next').onclick = function () { test.cur + 1 >= n ? review() : go(test.cur + 1) }
    if (back) $('#prevu').onclick = function () { for (var k = 1; k <= n; k++) { var i = (test.cur - k + n) % n; if (i <= test.max && test.ans[i] == null) return go(i) } }
    if (back) $('#nextu').onclick = function () { for (var k = 1; k <= n; k++) { var i = (test.cur + k) % n; if (i <= test.max && test.ans[i] == null) return go(i) } }
    main.querySelectorAll('input[name=o]').forEach(function (inp) { inp.onchange = function () { if (test.ans[test.cur] != null) return; var qid = test.rows[test.cur][0]; test.ans[test.cur] = +inp.value
      var now = Date.now(), o = (test.qa || {})[String(qid)] || {}, gap = o.back ? now - o.back : null
      var sig = { away: o.away || 0, gap: gap, active: test.seen && test.seen[qid] ? now - test.seen[qid] : null, lookup: !!(o.away && gap != null && gap < 4000) }
      if (sig.lookup) test.lookups = (test.lookups || 0) + 1
      persist(); question(true)
      if (!test.drill) rewardRoll(qid, sig) } })
  }
  function go(i) { if (test.ans[test.cur] == null) { test.left = test.left || {}; test.left[test.cur] = 1 } test.cur = Math.max(0, Math.min(test.rows.length - 1, i)); test.max = Math.max(test.max, test.cur); persist(); question() }
  function review() {
    var un = test.ans.filter(function (x) { return x == null }).length
    h(alertBox(false) +
      '<p>' + (un ? 'You have <b class="red">unanswered questions</b> on your test.' : 'All questions are answered.') + '</p>' +
      '<p style="font-size:24px">Please review all your answers.</p><p>Answered questions are locked and cannot be changed. To answer a question you skipped, click on the underlined question.</p>' +
      '<p>When you are sure you are finished, click the <b>Submit Test</b> button ONLY ONCE to submit your test.</p><button id="sub" style="padding:8px 14px">Submit Test</button>' +
      '<div class="review">' + test.rows.map(function (r, i) {
        var a = test.ans[i]
        return '<div class="q ' + (a == null ? 'unans' : '') + '"><span class="dot ' + (a == null ? 'n' : 's') + '"></span> ' + (a == null ? '<span class="red">?</span> ' : '') + '<a data-i="' + i + '">' + (i + 1) + '. ' + esc(r[1]) + '</a></div>' +
          r[2].map(function (o, k) { return '<div class="opt"><input type="radio" onclick="return false"' + (a === k ? ' checked' : '') + '>' + L[k] + '. ' + esc(o) + '</div>' }).join('')
      }).join('') + '</div>' +
      '<p>If you have finished reviewing your answers, click the "Submit Test" button to submit your test.</p><button id="sub2" style="padding:8px 14px">Submit Test</button>')
    wireAlert()
    $('#sub').onclick = $('#sub2').onclick = function () { if (un && !confirm('You have ' + un + ' unanswered question(s). Submit anyway?')) return; submit(false) }
    main.querySelectorAll('[data-i]').forEach(function (a) { a.onclick = function () { go(+a.dataset.i) } })
  }
  function submit() {
    acct(); clearInterval(timerId); closeCalc()
    var score = 0
    test.rows.forEach(function (r, i) { if (test.ans[i] === r[3]) score++ })
    var res = { id: test.id, name: test.name, ts: Date.now(), score: score, total: test.rows.length, ans: test.ans, rows: test.mixed ? test.rows : null, mixed: test.mixed, secs: Math.round(test.used / 1000), drill: !!test.drill, mins: test.mins }
    st.results[test.id] = res
    if (test.drill) {
      var now = Date.now(); st.drills = st.drills || []
      test.rows.forEach(function (r, i) { if (test.ans[i] == null) return; var ok = test.ans[i] === r[3]; if (r[5]) st.drills.push({ ts: now, pi: r[5], ok: ok ? 1 : 0, q: r[0] }); setCard(r[0], ok) })
      st.drills = st.drills.slice(-3000); st.active = null; save(); results(res); return
    }
    var ex = examById(test.id), items = test.rows.map(function (r, i) { var ok = test.ans[i] === r[3]; return ok ? [r[5] || '', r[6] || '', r[7] || '', 1] : [r[5] || '', r[6] || '', r[7] || '', 0, r[0], r[1].slice(0, 140)] })
    var rec = { exam_id: test.id, name: test.name, cluster: ex ? ex.cluster : 'Mixed', score: score, total: test.rows.length, seconds: Math.round(test.used / 1000), ans: test.ans, items: items, away_count: test.away || 0, away_seconds: test.awaySecs || 0, lookups: test.lookups || 0 }
    if (!st.hist) st.hist = []
    st.hist.push({ exam_id: rec.exam_id, name: rec.name, cluster: rec.cluster, score: score, total: rec.total, ans: test.ans, items: items, ts: Date.now(), secs: Math.round(test.used / 1000) })
    rest('attempts', 'POST', rec).catch(function () { st.pending = (st.pending || []).concat([rec]); save() })
    clearProgress(test.id); st.active = null; save()
    results(res)
  }

  // ---------- results / explanation ----------
  function expHtml(r) {
    var code = r[5], text = r[6], area = r[7]
    return '<div class="exp"><div><b>Explanation:</b> ' + (r[4] ? esc(r[4]) : 'None listed in this exam key.') + '</div>' +
      '<div><b>PI:</b> ' + (code ? esc(code) : 'None listed') + (text ? ' - ' + esc(text) : '') + (area && !/^Area code/.test(area) ? ' (' + esc(area) + ')' : '') + '</div></div>'
  }
  function results(res) {
    clearInterval(timerId); topright.innerHTML = '<button id="home">Test list</button>'
    $('#home').onclick = showList; mark('results', res.id)
    setBar(res.name + ' - Results'); document.body.classList.add('nocopy')
    var rows = res.rows || (rowsOf(res.id) || []), a = res.ans
    if (!rows.length) { var e = examById(res.id); if (e) return loadFile(e.file).then(function () { res.rows = null; results(res) }) }
    var html = '<p style="font-size:22px">Score: ' + res.score + ' / ' + res.total + ' (' + Math.round(100 * res.score / res.total) + '%)</p>' +
      (res.secs != null ? '<p>Time taken: ' + fmt(res.secs * 1000) + (res.secs > lim(res) * 60 ? ' - <span class="red">' + fmt((res.secs - lim(res) * 60) * 1000) + ' over the ' + lim(res) + ' minute limit</span>' : '') + '</p>' : '') +
      '<div class="note"><b>PLEASE NOTE:</b><ul><li>Questions answered incorrectly have an asterisk (<span class="red">*</span>) to their left and are highlighted in <span class="red">RED</span>.</li>' +
      '<li>The correct answer(s) have a double asterisk (<b class="green">**</b>) to their right and are highlighted in <span class="green">GREEN</span>.</li></ul></div>'
    var mp = {}, mk = []
    rows.forEach(function (r, i) { if (a[i] !== r[3] && r[5]) { if (!mp[r[5]]) { mp[r[5]] = { n: 0, t: r[6] || '' }; mk.push(r[5]) } mp[r[5]].n++ } })
    if (mk.length) {
      mk.sort(function (x, y) { return mp[y].n - mp[x].n })
      html += '<div class="sc-res"><b>Study what you missed</b><div class="sc-chips">' + mk.slice(0, 12).map(function (k) { return '<a href="#" data-pi="' + esc(k) + '" title="' + esc(mp[k].t) + '">' + esc(k) + (mp[k].t ? ' - ' + esc(mp[k].t.length > 48 ? mp[k].t.slice(0, 46) + '...' : mp[k].t) : '') + ' <span>' + mp[k].n + '</span></a>' }).join('') + '</div>' +
        '<button class="sc-btn pri" id="rs_drill">Quiz me on the PIs I missed (15 questions)</button> <button class="sc-btn" id="rs_sc">Open PI Study Center</button></div>'
    }
    rows.forEach(function (r, i) { html += qBlock(r, a[i] == null ? -1 : a[i], (i + 1) + '.', true) })
    html += '<p><button id="dl">Download Report</button> <button id="retake">' + (res.drill ? 'Quiz again' : 'Retake') + '</button>' + (res.drill ? ' <button id="rs_back">Back to Study Center</button>' : '') + '</p>'
    h(html)
    main.querySelectorAll('[data-pi]').forEach(function (x) { x.onclick = function (ev) { ev.preventDefault(); showPI(x.dataset.pi) } })
    if ($('#rs_sc')) $('#rs_sc').onclick = showStudy
    if ($('#rs_back')) $('#rs_back').onclick = showStudy
    if ($('#rs_drill')) $('#rs_drill').onclick = function () { drillCodes(mk, 15, this) }
    $('#dl').onclick = function () { downloadReport(res, rows) }
    $('#retake').onclick = function () { var e = examById(res.id); if (e) instructions(e); else instructions({ id: res.id, name: res.name, rows: rows, n: rows.length, mixed: true, drill: res.drill, mins: res.mins }) }
  }

  // ---------- report / account ----------
  function download(name, text, type) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/html' })); a.download = name
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove() }, 500)
  }
  var RCSS = '<style>body{font-family:Arial,Helvetica,sans-serif;margin:30px;color:#000}h1{font-size:22px}h2{font-size:18px;margin-top:26px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #666;padding:4px 6px;text-align:left;vertical-align:top;font-size:14px}.q{margin:16px 0 4px}.red{color:#e8291c}.green{color:#2f7d1f}.x{margin-left:30px;font-size:14px}</style>'
  function downloadReport(res, rows) {
    var a = res.ans, miss = [], byPi = {}
    rows.forEach(function (r, i) { if (a[i] !== r[3]) { miss.push(i); var k = r[5] || 'No PI'; byPi[k] = byPi[k] || { n: 0, t: r[6] || '' }; byPi[k].n++ } })
    var h2 = '<html><head><meta charset="utf-8"><title>Report</title>' + RCSS + '</head><body><h1>Ontario DECA Practice - Test Report</h1>' +
      '<p>' + esc(st.user.name) + ' - ' + esc(st.user.school) + '<br>' + esc(res.name) + '<br>' + new Date(res.ts || Date.now()).toLocaleString() + '</p>' +
      '<p><b>Score: ' + res.score + ' / ' + res.total + ' (' + Math.round(100 * res.score / res.total) + '%)</b> - Wrong: ' + miss.filter(function (i) { return a[i] != null }).length + ' - Unanswered: ' + miss.filter(function (i) { return a[i] == null }).length + '</p>'
    var keys = Object.keys(byPi).sort(function (x, y) { return byPi[y].n - byPi[x].n })
    if (keys.length) h2 += '<h2>Missed questions by PI</h2><table><tr><th>PI</th><th>Description</th><th>Missed</th></tr>' + keys.map(function (k) { return '<tr><td>' + esc(k) + '</td><td>' + esc(byPi[k].t) + '</td><td>' + byPi[k].n + '</td></tr>' }).join('') + '</table>'
    h2 += '<h2>Questions answered incorrectly or left blank</h2>'
    miss.forEach(function (i) {
      var r = rows[i], u = a[i]
      h2 += '<div class="q"><b>' + (i + 1) + '.</b> ' + esc(r[1]) + '</div><div class="x red">Your answer: ' + (u == null ? '(none)' : L[u] + '. ' + esc(r[2][u])) + '</div><div class="x green">Correct answer: ' + L[r[3]] + '. ' + esc(r[2][r[3]]) + '</div>' +
        '<div class="x">Explanation: ' + esc(r[4] || 'None listed') + '</div><div class="x">PI: ' + esc(r[5] || 'None') + (r[6] ? ' - ' + esc(r[6]) : '') + '</div>'
    })
    if (!miss.length) h2 += '<p>Perfect score - nothing missed.</p>'
    download('DECA-report-' + res.name.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 40) + '.html', h2 + '</body></html>')
  }
  function agg() {
    var H = st.hist || [], pi = {}, ar = {}, cl = {}, qs = {}
    H.forEach(function (t) {
      var c = cl[t.cluster] = cl[t.cluster] || { s: 0, n: 0, t: 0 }; c.s += t.score; c.t += t.total; c.n++
      t.items.forEach(function (it) {
        var k = it[0] || 'No PI', p = pi[k] = pi[k] || { t: 0, w: 0, txt: it[1] }; p.t++; if (!it[3]) p.w++; if (!p.txt) p.txt = it[1]
        var a = it[2] || 'Other', q = ar[a] = ar[a] || { t: 0, w: 0 }; q.t++; if (!it[3]) q.w++
        if (!it[3] && it[4]) { var m = qs[it[4]] = qs[it[4]] || { n: 0, q: it[5] }; m.n++ }
      })
    })
    return { H: H, pi: pi, ar: ar, cl: cl, qs: qs }
  }
  function bars(rows, color) {
    return rows.map(function (r) { return '<div class="hb"><div class="hb-l" title="' + esc(r.title || r.label) + '">' + esc(r.label) + '</div><div class="hb-t"><div style="width:' + Math.max(0, Math.min(100, r.v)) + '%;background:' + (r.color || color) + '"></div></div><div class="hb-r">' + esc(r.right) + '</div></div>' }).join('')
  }
  // ---------- admin portal ----------
  var SCHOOL = 'A.B. Lucas S.S.'
  var adm = { tab: 'overview', q: '', f: 'all', k: 'name', dir: 1, sel: {}, rows: [], view: [], ov: null, prog: [], groups: [], pools: [], poolSel: '', weak: null, size: 3, pool: {}, poolInit: false, skipG: false, built: null }
  function demoOn() { try { return localStorage.getItem('decaweb.demo') === '1' } catch (e) { return false } }
  function setDemo(v) { try { localStorage.setItem('decaweb.demo', v ? '1' : '0') } catch (e) {} }
  function ago(ts) { if (!ts) return 'never'; var d = Math.floor((Date.now() - Date.parse(ts)) / 864e5); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago' }
  function dur(s) { s = Math.round(s || 0); return Math.floor(s / 60) + 'm ' + (s % 60) + 's' }
  function num1(x) { return String(Math.round(x * 10) / 10) }
  function hue(s) { var x = 0; for (var i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) % 360; return x }
  function avatar(name, big) { var n = String(name || '?').trim(), p = n.split(/\s+/), t = ((p[0] || '')[0] || '') + ((p.length > 1 ? p[p.length - 1][0] : '') || ''), hh = hue(n); return '<span class="ad-av' + (big ? ' big' : '') + '" style="background:hsl(' + hh + ',60%,92%);color:hsl(' + hh + ',55%,32%)">' + esc(t.toUpperCase()) + '</span>' }
  function partials(email) { return adm.prog.filter(function (p) { return p.email === email }) }
  function partialSum(email) { return partials(email).reduce(function (a, p) { return a + p.answered / p.total }, 0) }
  function examsDone(r) { return (r.tests || 0) + partialSum(r.email) }
  function flagsOf(email) { return (adm.flags || []).filter(function (f) { return f.email === email }) }
  function flagBadge(email) {
    var F = flagsOf(email); if (!F.length) return ''
    var block = F.filter(function (f) { return f.blocking })[0]
    if (block) return ' <span class="ad-badge red" title="' + esc(block.exam + ': ' + block.fast + '. Their most recent first attempt, so they can\'t win Rockets candy until their next normal test.') + '">&#9873; Abnormal</span>'
    var serious = F.filter(function (f) { return f.kind !== 'tab' }).length
    return ' <span class="ad-badge ' + (serious ? 'red' : 'amber') + '" title="' + esc(F.slice(0, 5).map(function (f) { return f.exam + ': ' + f.reason }).join('\n')) + '">&#9873; Flagged ' + F.length + '</span>'
  }
  // admin: Rockets reward status in the student drawer, with a guaranteed win option
  function adRewardCard(email) {
    var box = document.getElementById('ad_rw'); if (!box || box.dataset.email !== email) return
    rpc('admin_grant_status', { p_email: email }).then(function (s) {
      if (!s || box.dataset.email !== email) return
      var g = s.grant, html
      if (s.won) html = '<p><b>Won</b> ' + ago(s.won_at) + (g && g.used_at ? ' (guaranteed by an admin)' : '') + '. They get their candy at the next meeting.</p>'
      else if (g && !g.used_at) html = '<p><b>Guaranteed win pending.</b> They\'ll win on a random question within their next ' + g.within + ' answered exam questions (' + g.answered + ' answered so far). The integrity checks are skipped for this.</p><button class="ad-btn sm" data-rwcancel="' + esc(email) + '">Cancel guarantee</button>'
      else html = '<p>Not won yet. ' + (s.eligible ? 'Currently eligible for the normal 1-in-50 chance per question.' : 'Currently <b>not eligible</b> (most recent first attempt was flagged, or they abandon too many exams).') + '</p><button class="ad-btn sm" data-rwgrant="' + esc(email) + '">Guarantee a win in their next 50 questions</button>'
      box.innerHTML = html
    }, function () { box.innerHTML = '<p class="ad-note">Couldn\'t load reward status.</p>' })
  }
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && (e.target.closest('[data-rwgrant]') || e.target.closest('[data-rwcancel]')); if (!b) return
    var email = b.dataset.rwgrant || b.dataset.rwcancel, grant = !!b.dataset.rwgrant
    if (grant && !confirm('Guarantee this student a Rockets candy within their next 50 answered exam questions? The integrity checks are skipped.')) return
    b.disabled = true
    rpc(grant ? 'admin_grant_reward' : 'admin_cancel_grant', grant ? { p_email: email, p_within: 50 } : { p_email: email }).then(function () { adRewardCard(email) }, function (er) { b.disabled = false; alert(er.message) })
  })
  // admin: "Looks fine" clears a flagged test (it then never counts against the student)
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('[data-flagok]'); if (!b) return
    b.disabled = true; b.textContent = 'Saving...'
    rpc('admin_flag_ok', { p_id: +b.dataset.flagok, p_ok: true }).then(function () { return rpc('admin_flags') }).then(function (r) { adm.flags = r || []; adOpen(b.dataset.email) }, function (er) { b.disabled = false; b.textContent = 'Looks fine'; alert('Could not save: ' + er.message) })
  })

  function sStatus(r) {
    if (!r.tests) return partials(r.email).length ? ['In progress', 'blue'] : r.last_sign_in ? ['Not started', 'gray'] : ['Invited', 'gray']
    var d = (Date.now() - Date.parse(r.last_test)) / 864e5
    return d < 7 ? ['Active', 'green'] : d < 21 ? ['Slipping', 'amber'] : ['Inactive', 'red']
  }
  function badge(r) { var s = sStatus(r); return '<span class="ad-badge ' + s[1] + '">' + s[0] + '</span>' }
  function copyText(t) { try { if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t) } catch (e) {} var a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); try { document.execCommand('copy') } catch (e) {} a.remove(); return Promise.resolve() }
  function toast(t) { var d = document.createElement('div'); d.className = 'ad-toast'; d.textContent = t; (main.querySelector('.ad-shell') || document.body).appendChild(d); setTimeout(function () { d.remove() }, 2600) }
  function shell() { return main.querySelector('.ad-shell') || document.body }
  function adModal(o) {
    return new Promise(function (res) {
      var m = document.createElement('div'); m.className = 'ad-modal'
      m.innerHTML = '<div class="ad-dlg"><h3>' + esc(o.title) + '</h3>' + (o.text ? '<p>' + esc(o.text) + '</p>' : '') + (o.input != null ? '<input id="ad_in" value="' + esc(o.input) + '">' : '') + '<div class="ad-act"><button class="ad-btn" id="ad_no">Cancel</button><button class="ad-btn ' + (o.danger ? 'danger' : 'pri') + '" id="ad_ok">' + esc(o.ok || 'OK') + '</button></div></div>'
      shell().appendChild(m)
      var done = function (v) { m.remove(); res(v) }
      m.querySelector('#ad_no').onclick = function () { done(null) }
      m.querySelector('#ad_ok').onclick = function () { done(o.input != null ? m.querySelector('#ad_in').value : true) }
      m.onclick = function (e) { if (e.target === m) done(null) }
      var i = m.querySelector('#ad_in'); if (i) { i.focus(); i.select(); i.onkeydown = function (e) { if (e.key === 'Enter') m.querySelector('#ad_ok').click() } }
    })
  }
  var ICON = {
    overview: '<svg viewBox="0 0 24 24"><path d="M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z"/></svg>',
    students: '<svg viewBox="0 0 24 24"><path d="M16 11c1.7 0 3-1.3 3-3s-1.3-3-3-3-3 1.3-3 3 1.3 3 3 3zm-8 0c1.7 0 3-1.3 3-3S9.7 5 8 5 5 6.3 5 8s1.3 3 3 3zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1 1.2.8 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z"/></svg>',
    groups: '<svg viewBox="0 0 24 24"><path d="M12 12.75c1.63 0 3.07.39 4.24.9 1.08.48 1.76 1.56 1.76 2.73V18H6v-1.61c0-1.18.68-2.26 1.76-2.73 1.17-.52 2.61-.91 4.24-.91zM4 13c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm1.13 1.1c-.37-.06-.74-.1-1.13-.1-.99 0-1.93.21-2.78.58A2.01 2.01 0 0 0 0 16.43V18h4.5v-1.61c0-.83.23-1.61.63-2.29zM20 13c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm4 3.43c0-.81-.48-1.53-1.22-1.85A6.95 6.95 0 0 0 20 14c-.39 0-.76.04-1.13.1.4.68.63 1.46.63 2.29V18H24v-1.57zM12 6c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3z"/></svg>',
    adv: '<svg viewBox="0 0 24 24"><path d="M12 2l2.4 5 5.6.8-4 3.9.9 5.5L12 14.6 7.1 17.2l.9-5.5-4-3.9 5.6-.8z M5 20h14v2H5z"/></svg>',
    scases: '<svg viewBox="0 0 24 24"><path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-3 0-9 1.5-9 4.5V20h12.3A6.5 6.5 0 0 1 15 13.6 12 12 0 0 0 9 13zm9.5 0a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zm-.7 6.7-2-2 .9-.9 1.1 1.1 2.5-2.5.9.9z"/></svg>',
    cases: '<svg viewBox="0 0 24 24"><path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/></svg>',
    add: '<svg viewBox="0 0 24 24"><path d="M15 12c2.2 0 4-1.8 4-4s-1.8-4-4-4-4 1.8-4 4 1.8 4 4 4zm-9-2V7H4v3H1v2h3v3h2v-3h3v-2H6zm9 4c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4z"/></svg>'
  }
  var EVC = { ACT: 'Finance', PFN: 'Business Administration Core', PEN: 'Business Administration Core', PMCD: 'Business Administration Core', SLDA: 'Business Administration Core', JLDA: 'Business Administration Core', ASM: 'Marketing', BSM: 'Marketing', FMS: 'Marketing', MCS: 'Marketing', RMS: 'Marketing', STDM: 'Marketing', HRM: 'Business Management & Administration', HTDM: 'Hospitality & Tourism' }
  var CLA = {"Business Administration Core":["Business Law","Communication Skills","Customer Relations","Economics","Emotional Intelligence","Financial Analysis","Human Resources","Marketing","Information Management","Operations","Professional Development"],"Business Management & Administration":["Operations","Strategic Management","Business Law","Communication Skills","Emotional Intelligence","Economics","Financial Analysis","Customer Relations","Human Resources","Marketing","Information Management","Professional Development","Knowledge Management","Project Management","Quality Management","Risk Management"],"Finance":["Business Law","Communication Skills","Customer Relations","Economics","Emotional Intelligence","Financial Analysis","Human Resources","Marketing","Information Management","Operations","Professional Development","Financial-Info Management","Risk Management"],"Hospitality & Tourism":["Business Law","Channel Management","Communication Skills","Customer Relations","Economics","Emotional Intelligence","Financial Analysis","Human Resources","Marketing-Info Management","Marketing","Market Planning","Information Management","Operations","Professional Development","Pricing","Product/Service Management","Promotion","Selling","Strategic Management"],"Marketing":["Business Law","Channel Management","Communication Skills","Customer Relations","Economics","Emotional Intelligence","Financial Analysis","Human Resources","Marketing-Info Management","Marketing","Market Planning","Information Management","Operations","Professional Development","Pricing","Product/Service Management","Promotion","Selling"]}
  var PRIO = ['Financial Analysis', 'Channel Management', 'Operations', 'Strategic Management']
  function accOf(email, area) { var w = (adm.weak || []).filter(function (x) { return x.email === email })[0], a = w && (w.areas || []).filter(function (x) { return x.area === area })[0]; return a && a.seen ? (a.seen - a.wrong) / a.seen : null }
  function evOf(email) { return (adm.ev || {})[email] || '' }
  function evLine(email) { var e = evOf(email); return e ? esc(e) + ' &middot; ' + esc(EVC[e] || 'Unknown cluster') : '<span class="mut">No event set</span>' }
  function advBuild(list, size) {
    var MIN = 3, CUT = .75, st = [], nodata = []
    list.forEach(function (r) {
      var e = evOf(r.email), tested = CLA[EVC[e]] || [], w = (adm.weak || []).filter(function (x) { return x.email === r.email })[0], weak = {}
      ;(w && w.areas || []).forEach(function (a) { if (tested.indexOf(a.area) < 0 || a.seen < MIN) return; var acc = (a.seen - a.wrong) / a.seen; if (acc < CUT) weak[a.area] = { acc: acc, seen: a.seen, def: (a.wrong + 1) / (a.seen + 2) } })
      if (!e) nodata.push({ r: r, why: 'no event set' }); else if (!w) nodata.push({ r: r, why: 'no finished exams yet' }); else st.push({ r: r, weak: weak })
    })
    var left = st.slice(), groups = []
    var cands = function (A, pool) { return pool.filter(function (s) { return s.weak[A] }).sort(function (a, b) { return b.weak[A].def - a.weak[A].def }) }
    var areas = function (pool) { var o = {}; pool.forEach(function (s) { Object.keys(s.weak).forEach(function (k) { o[k] = 1 }) }); return Object.keys(o) }
    var pick = function (n) { var best = null; areas(left).sort(function (a, b) { return (PRIO.indexOf(a) < 0) - (PRIO.indexOf(b) < 0) }).forEach(function (A) { if (best && best.p && PRIO.indexOf(A) < 0) return; var c = cands(A, left); if (c.length < n) return; var t = c.slice(0, n), sc = t.reduce(function (q, s) { return q + s.weak[A].def }, 0) / n; if (!best || sc > best.sc) best = { A: A, m: t, sc: sc, p: PRIO.indexOf(A) >= 0 } }); return best }
    var b
    while ((b = pick(size))) { groups.push({ area: b.A, m: b.m }); left = left.filter(function (s) { return b.m.indexOf(s) < 0 }) }
    left = left.filter(function (s) { var g = groups.filter(function (g) { return s.weak[g.area] && g.m.length < size + 1 }).sort(function (x, y) { return (PRIO.indexOf(x.area) < 0) - (PRIO.indexOf(y.area) < 0) || s.weak[y.area].def - s.weak[x.area].def })[0]; if (g) { g.m.push(s); return false } return true })
    while (size > 2 && (b = pick(2))) { groups.push({ area: b.A, m: b.m, small: true }); left = left.filter(function (s) { return b.m.indexOf(s) < 0 }) }
    groups.forEach(function (g) { var se = 0, wr = 0; g.m.forEach(function (s) { var w = (adm.weak || []).filter(function (x) { return x.email === s.r.email })[0]; (w.areas || []).forEach(function (a) { if (a.area === g.area) { se += a.seen; wr += a.wrong } }) }); g.acc = se ? (se - wr) / se : 0 })
    left.forEach(function (s) { nodata.push({ r: s.r, why: Object.keys(s.weak).length ? 'nobody shares their weak topic' : 'no weak topic on their exam (all 75%+)' }) })
    return { groups: groups, out: nodata }
  }
  function adAdvanced(rebuild) {
    if (!adm.weak) { $('#ad_c').innerHTML = '<div class="ad-load">Working out who struggles with what...</div>'; return rpc('admin_weakness').then(function (w) { adm.weak = w; adAdvanced(true) }) }
    adm.advN = adm.advN || 3
    var pools = adm.pools || [], pool = adm.advP || ''
    if (rebuild || !adm.advRes) {
      var list = adm.rows.filter(function (r) { if (!pool) return true; var p = pools.filter(function (x) { return String(x.id) === pool })[0]; return !p || p.members.some(function (m) { return m.email === r.email }) })
      adm.advRes = advBuild(list, adm.advN)
    }
    var res = adm.advRes
    res.groups.forEach(function (g) { var se = 0, wr = 0; g.m.forEach(function (s) { var w = (adm.weak || []).filter(function (x) { return x.email === s.r.email })[0]; (w && w.areas || []).forEach(function (a) { if (a.area === g.area) { se += a.seen; wr += a.wrong } }) }); g.acc = se ? (se - wr) / se : null })
    var pct = function (email, area) { var a = accOf(email, area); return a == null ? '<span class="ad-badge">no data</span>' : '<span class="ad-badge ' + (a < .75 ? 'red' : 'green') + '">' + Math.round(a * 100) + '%</span>' }
    var notTested = function (email, area) { return (CLA[EVC[evOf(email)]] || []).indexOf(area) < 0 }
    var mem = function (g, gi) { return g.m.map(function (s, mi) { return '<div class="ad-advm">' + avatar(s.r.name) + '<div><a href="#" data-o="' + esc(s.r.email) + '"><b>' + esc(s.r.name) + '</b></a><small>' + evLine(s.r.email) + (notTested(s.r.email, g.area) ? ' &middot; <span style="color:#d97706">not on their exam</span>' : '') + '</small></div>' + pct(s.r.email, g.area) + '<button class="ad-x" title="Remove from group" data-rm="' + gi + ':' + mi + '">&times;</button></div>' }).join('') }
    var opts = res.groups.map(function (g, i) { return '<option value="' + i + '">' + esc(g.area) + ' (' + g.m.length + ')</option>' }).join('')
    $('#ad_c').innerHTML = '<div class="ad-card"><div class="ad-row" style="align-items:flex-end;gap:16px;flex-wrap:wrap"><label class="ad-lab">Group size<br><input type="number" id="av_n" min="2" max="12" value="' + adm.advN + '" style="width:80px"></label>' +
      '<label class="ad-lab">Students<br><select id="av_p"><option value="">All students</option>' + pools.map(function (p) { return '<option value="' + p.id + '"' + (String(p.id) === pool ? ' selected' : '') + '>' + esc(p.name) + ' (' + p.members.length + ')</option>' }).join('') + '</select></label>' +
      '<button class="ad-btn pri" id="av_go">Rebuild</button><button class="ad-btn" id="av_new">New group</button></div><p class="ad-note" style="margin-top:10px">Each group shares exactly one weak topic that is on every member\'s exam (based on their event\'s cluster). A topic counts as weak when the student scores under 75% on it with at least 3 questions seen. Priority topics come first when possible: ' + PRIO.join(', ') + '. Rebuild clears manual changes.</p></div>' +
      '<div class="ad-ct" style="margin:18px 0 10px"><h2>Groups</h2><span>' + res.groups.length + '</span></div>' +
      (res.groups.length ? '<div class="ad-grid g2">' + res.groups.map(function (g, i) { return '<div class="ad-card"><div class="ad-ct"><h2>' + esc(g.area) + (PRIO.indexOf(g.area) >= 0 ? ' <span class="ad-badge blue">Priority</span>' : '') + (g.manual ? ' <span class="ad-badge">Manual</span>' : '') + '</h2><span>' + g.m.length + ' student' + (g.m.length === 1 ? '' : 's') + (g.acc != null ? ' &middot; ' + Math.round(g.acc * 100) + '% together' : '') + '</span></div>' + (g.small ? '<p class="ad-note">Smaller group: not enough students share this topic for a full group.</p>' : '') + '<div class="ad-advl">' + (g.m.length ? mem(g, i) : '<span class="mut">No members yet. Add students from Not placed below.</span>') + '</div><div class="ad-row" style="margin-top:12px"><button class="ad-btn pri" data-av="' + i + '">Save as group</button><button class="ad-btn" data-ac="' + i + '">Copy emails</button><button class="ad-btn danger" data-ad="' + i + '">Remove group</button></div></div>' }).join('') + '</div>' : '<div class="ad-card"><div class="ad-empty">No groups yet. Students need finished exams with a shared weak topic, or click New group.</div></div>') +
      (res.out.length ? '<div class="ad-ct" style="margin:22px 0 10px"><h2>Not placed</h2><span>' + res.out.length + '</span></div><div class="ad-card"><div class="ad-advl">' + res.out.map(function (o, oi) { return '<div class="ad-advm">' + avatar(o.r.name) + '<div><a href="#" data-o="' + esc(o.r.email) + '"><b>' + esc(o.r.name) + '</b></a><small>' + evLine(o.r.email) + ' &middot; ' + esc(o.why) + '</small></div>' + (res.groups.length ? '<select data-to="' + oi + '"><option value="">Add to group...</option>' + opts + '</select>' : '') + '</div>' }).join('') + '</div></div>' : '')
    var draw = function () { adAdvanced() }
    $('#av_n').onchange = function () { adm.advN = Math.max(2, Math.min(12, +this.value || 3)); adAdvanced(true) }
    $('#av_p').onchange = function () { adm.advP = this.value; adAdvanced(true) }
    $('#av_go').onclick = function () { adm.advN = Math.max(2, Math.min(12, +$('#av_n').value || 3)); adAdvanced(true) }
    $('#av_new').onclick = function () { advNew(res, draw) }
    main.querySelectorAll('[data-o]').forEach(function (a) { a.onclick = function (ev) { ev.preventDefault(); adOpen(a.dataset.o) } })
    main.querySelectorAll('[data-to]').forEach(function (sel) { sel.onchange = function () { if (sel.value === '') return; var o = res.out.splice(+sel.dataset.to, 1)[0], g = res.groups[+sel.value]; g.m.push({ r: o.r, weak: {}, why: o.why }); toast(o.r.name + ' added to ' + g.area); draw() } })
    main.querySelectorAll('[data-rm]').forEach(function (b) { b.onclick = function () { var p = b.dataset.rm.split(':'), g = res.groups[+p[0]], s = g.m.splice(+p[1], 1)[0]; res.out.push({ r: s.r, why: s.why || 'removed from ' + g.area }); draw() } })
    main.querySelectorAll('[data-ad]').forEach(function (b) { b.onclick = function () { var g = res.groups.splice(+b.dataset.ad, 1)[0]; g.m.forEach(function (s) { res.out.push({ r: s.r, why: s.why || 'group removed' }) }); draw() } })
    main.querySelectorAll('[data-av]').forEach(function (b) { b.onclick = function () { var g = res.groups[+b.dataset.av]; adGroupEdit(null, g.m.map(function (s) { return s.r.email }), g.area, 'Common weakness: ' + g.area) } })
    main.querySelectorAll('[data-ac]').forEach(function (b) { b.onclick = function () { copyText(res.groups[+b.dataset.ac].m.map(function (s) { return s.r.email }).join(', ')).then(function () { toast('Emails copied') }) } })
  }
  function advNew(res, done) {
    var all = {}; Object.keys(CLA).forEach(function (c) { CLA[c].forEach(function (a) { all[a] = 1 }) })
    var topics = Object.keys(all).sort(function (a, b) { return (PRIO.indexOf(a) < 0) - (PRIO.indexOf(b) < 0) || a.localeCompare(b) })
    var m = document.createElement('div'); m.className = 'ad-modal'
    m.innerHTML = '<div class="ad-dlg"><h3>New group</h3><label class="ad-lab">Common weakness<br><select id="nw_t" style="width:100%">' + topics.map(function (t) { return '<option>' + esc(t) + '</option>' }).join('') + '</select></label>' +
      '<p class="ad-note" style="margin:12px 0 6px">Students not placed yet (you can also add them later):</p><div class="ad-advl" id="nw_l" style="max-height:300px;overflow:auto"></div>' +
      '<div class="ad-act"><button class="ad-btn" id="nw_no">Cancel</button><button class="ad-btn pri" id="nw_ok">Create group</button></div></div>'
    shell().appendChild(m)
    var list = function () { var t = $('#nw_t').value; $('#nw_l').innerHTML = res.out.length ? res.out.map(function (o, i) { var a = accOf(o.r.email, t), nt = (CLA[EVC[evOf(o.r.email)]] || []).indexOf(t) < 0; return '<label class="ad-advm"><input type="checkbox" data-nw="' + i + '">' + avatar(o.r.name) + '<div><b>' + esc(o.r.name) + '</b><small>' + evLine(o.r.email) + (nt ? ' &middot; <span style="color:#d97706">not on their exam</span>' : '') + '</small></div><span class="ad-badge">' + (a == null ? 'no data' : Math.round(a * 100) + '%') + '</span></label>' }).join('') : '<span class="mut">Everyone is already in a group.</span>' }
    list(); $('#nw_t').onchange = list
    $('#nw_no').onclick = function () { m.remove() }
    $('#nw_ok').onclick = function () {
      var picked = [].slice.call(m.querySelectorAll('[data-nw]:checked')).map(function (c) { return +c.dataset.nw }).sort(function (a, b) { return b - a })
      var g = { area: $('#nw_t').value, m: [], manual: true }
      picked.forEach(function (i) { var o = res.out.splice(i, 1)[0]; g.m.unshift({ r: o.r, weak: {}, why: o.why }) })
      res.groups.push(g); m.remove(); toast('Group created'); done()
    }
  }
  function showAdmin(tab) {
    clearInterval(timerId); test = null; mark('admin'); setBar('Admin'); document.body.className = 'admin'; $('#leg').innerHTML = ''; topright.innerHTML = ''
    if (typeof tab === 'string') adm.tab = tab
    var nav = [['overview', 'Overview'], ['students', 'Students'], ['groups', 'Groups'], ['adv', 'Advanced groups'], ['scases', 'Student cases'], ['cases', 'Case library'], ['add', 'Add students']]
    h('<div class="ad-shell"><aside class="ad-side"><div class="ad-brand"><span class="ad-mark">D</span><div><b>DECA Practice</b><small>Admin</small></div></div><nav>' +
      nav.map(function (n) { return '<a href="#" data-t="' + n[0] + '">' + ICON[n[0]] + '<span>' + n[1] + '</span></a>' }).join('') + '</nav>' +
      '<div class="ad-foot"><a href="#" id="ad_stu">Student view</a><a href="#" id="ad_out">Log out</a></div></aside><section class="ad-main"><header class="ad-head"><div><h1 id="ad_h1"></h1><p id="ad_sub"></p></div><div><button class="ad-btn" id="ad_ref">Refresh</button></div></header><div id="ad_c"><div class="ad-load">Loading...</div></div></section></div>')
    main.querySelectorAll('[data-t]').forEach(function (a) { a.onclick = function (ev) { ev.preventDefault(); adm.tab = a.dataset.t; adDraw() } })
    $('#ad_stu').onclick = function (ev) { ev.preventDefault(); showList() }
    $('#ad_out').onclick = function (ev) { ev.preventDefault(); logout() }
    $('#ad_ref').onclick = function () { adm.weak = null; adLoad().then(adDraw).then(function () { toast('Refreshed') }) }
    adLoad().then(adDraw)
  }
  function adLoad() {
    return Promise.all([rpc('admin_overview'), rpc('admin_students2'), rpc('admin_progress'), rpc('admin_groups'), rpc('admin_events'), rpc('admin_flags').catch(function () { return [] })]).then(function (r) { adm.flags = r[5] || []; adm.ev = {}; (r[4] || []).forEach(function (x) { adm.ev[x.email] = x.event || '' }); adm.ov = r[0]; adm.rows = r[1].filter(function (s) { return !s.is_admin }); adm.prog = r[2] || []; var all = r[3] || []; adm.groups = all.filter(function (g) { return g.kind !== 'pool' }); adm.pools = all.filter(function (g) { return g.kind === 'pool' }) }).catch(function (e) { var c = $('#ad_c'); if (c) c.innerHTML = '<div class="ad-card">Could not load: ' + esc(e && e.msg || 'network error') + '</div>'; throw e })
  }
  function adDraw() {
    if (!adm.ov) return
    var meta = { overview: ['Overview', 'How your students are doing across all practice exams'], students: ['Students', 'Everyone with an account, how active they are, and how they are scoring'], groups: ['Groups', 'Put students with similar weaknesses together so you can teach them together'], adv: ['Advanced groups', 'Groups built around one shared weak topic that every member will actually be tested on'], add: ['Add students', 'Create accounts so students can sign in and save their results'], scases: ['Student cases', 'Who is practicing cases with whom right now, and how everyone is scoring'], cases: ['Case library', 'Role-play and case-study cases students practice with, and who has practiced them'] }[adm.tab]
    $('#ad_h1').textContent = meta[0]; $('#ad_sub').textContent = meta[1]
    main.querySelectorAll('[data-t]').forEach(function (a) { a.classList.toggle('on', a.dataset.t === adm.tab) })
    var onT = main.querySelector('.ad-side nav [data-t].on'); if (onT && onT.parentNode.scrollWidth > onT.parentNode.clientWidth) onT.parentNode.scrollLeft = onT.offsetLeft - 12
    window.scrollTo(0, 0)
    clearInterval(adLiveT)
    if (adm.tab === 'overview') adOverview(); else if (adm.tab === 'students') adStudents(); else if (adm.tab === 'groups') adGroups(); else if (adm.tab === 'adv') adAdvanced(); else if (adm.tab === 'cases') adCases(); else if (adm.tab === 'scases') adStudentCases(); else adAdd()
  }
  // charts
  function chDaily(d) {
    var W = 640, H = 210, L = 30, B = 26, T = 10, mx = Math.max.apply(null, d.map(function (x) { return x.n }).concat([1]))
    if (mx < 4) mx = 4
    var bw = (W - L) / d.length, g = ''
    for (var i = 0; i <= 4; i++) { var y = T + (H - B - T) * i / 4; g += '<line x1="' + L + '" x2="' + W + '" y1="' + y + '" y2="' + y + '" stroke="#e8ecf4"/><text x="' + (L - 6) + '" y="' + (y + 4) + '" text-anchor="end" font-size="11" fill="#94a3b8">' + Math.round(mx * (4 - i) / 4) + '</text>' }
    d.forEach(function (x, i) { var hh = (H - B - T) * x.n / mx, xx = L + i * bw + bw * .2; g += '<rect x="' + xx + '" y="' + (H - B - hh) + '" width="' + bw * .6 + '" height="' + Math.max(hh, x.n ? 2 : 0) + '" rx="4" fill="#2563eb"><title>' + x.d + ': ' + x.n + ' tests' + (x.n ? ', avg ' + x.avg + '%' : '') + '</title></rect>'; if (i % 2 === 1 || d.length < 8) g += '<text x="' + (xx + bw * .3) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="11" fill="#94a3b8">' + x.d.split(' ')[1] + '</text>' })
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="ad-svg">' + g + '</svg>'
  }
  function chTrend(T) {
    var pts = T.slice().reverse().map(function (t) { return { v: Math.round(100 * t.score / t.total), t: t } })
    if (!pts.length) return '<div class="ad-empty">No tests yet</div>'
    var W = 520, H = 170, L = 30, B = 12, T0 = 10, n = pts.length, gx = function (i) { return n === 1 ? (L + W) / 2 : L + (W - L - 10) * i / (n - 1) }, gy = function (v) { return T0 + (H - B - T0) * (1 - v / 100) }, g = ''
    ;[0, 50, 100].forEach(function (v) { g += '<line x1="' + L + '" x2="' + W + '" y1="' + gy(v) + '" y2="' + gy(v) + '" stroke="#e8ecf4"/><text x="' + (L - 6) + '" y="' + (gy(v) + 4) + '" text-anchor="end" font-size="11" fill="#94a3b8">' + v + '</text>' })
    g += '<polyline fill="none" stroke="#2563eb" stroke-width="2.5" points="' + pts.map(function (p, i) { return gx(i) + ',' + gy(p.v) }).join(' ') + '"/>'
    pts.forEach(function (p, i) { g += '<circle cx="' + gx(i) + '" cy="' + gy(p.v) + '" r="4" fill="#fff" stroke="#2563eb" stroke-width="2"><title>' + esc(p.t.name) + ': ' + p.v + '% (' + new Date(p.t.taken_at).toLocaleDateString() + ')</title></circle>' })
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="ad-svg">' + g + '</svg>'
  }
  function chDonut(seg) {
    var tot = seg.reduce(function (a, s) { return a + s.n }, 0), C = 2 * Math.PI * 52, off = 0
    var arcs = seg.map(function (s) { if (!s.n) return ''; var len = C * s.n / tot, r = '<circle r="52" cx="70" cy="70" fill="none" stroke="' + s.c + '" stroke-width="18" stroke-dasharray="' + len + ' ' + (C - len) + '" stroke-dashoffset="' + (-off) + '" transform="rotate(-90 70 70)"><title>' + s.l + ': ' + s.n + '</title></circle>'; off += len; return r }).join('')
    return '<div class="ad-donut"><svg viewBox="0 0 140 140"><circle r="52" cx="70" cy="70" fill="none" stroke="#eef1f7" stroke-width="18"/>' + arcs + '<text x="70" y="68" text-anchor="middle" font-size="26" font-weight="700" fill="#0f172a">' + tot + '</text><text x="70" y="86" text-anchor="middle" font-size="11" fill="#64748b">students</text></svg><ul>' + seg.map(function (s) { return '<li><i style="background:' + s.c + '"></i>' + s.l + '<b>' + s.n + '</b></li>' }).join('') + '</ul></div>'
  }
  function hbars(rows) { return rows.length ? '<div class="ad-hb">' + rows.map(function (r) { return '<div class="ad-hr"><div class="ad-hl" title="' + esc(r.title || r.label) + '">' + esc(r.label) + '</div><div class="ad-ht"><div style="width:' + Math.max(2, Math.min(100, r.v)) + '%;background:' + r.c + '"></div></div><div class="ad-hv">' + esc(r.right) + '</div></div>' }).join('') + '</div>' : '<div class="ad-empty">Nothing to show yet</div>' }
  function heat(areas) { return areas.length ? '<div class="ad-heat">' + areas.map(function (a) { var p = Math.round(100 * (a.seen - a.wrong) / a.seen), hh = Math.round(p * 1.2); return '<div style="background:hsl(' + hh + ',75%,91%);color:hsl(' + hh + ',60%,26%)" title="' + esc(a.area) + ': ' + (a.seen - a.wrong) + ' right of ' + a.seen + '"><b>' + p + '%</b><span>' + esc(a.area) + '</span></div>' }).join('') + '</div>' : '<div class="ad-empty">Nothing to show yet</div>' }
  function card(title, body, sub, cls) { return '<div class="ad-card ' + (cls || '') + '"><div class="ad-ct"><h2>' + title + '</h2>' + (sub ? '<span>' + sub + '</span>' : '') + '</div>' + body + '</div>' }
  function kpi(label, val, sub, tone) { return '<div class="ad-kpi"><span>' + label + '</span><b' + (tone ? ' class="' + tone + '"' : '') + '>' + val + '</b><small>' + sub + '</small></div>' }
  function table(head, rows) { return rows.length ? '<table class="ad-t"><thead><tr>' + head.map(function (x) { return '<th>' + x + '</th>' }).join('') + '</tr></thead><tbody>' + rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + c + '</td>' }).join('') + '</tr>' }).join('') + '</tbody></table>' : '<div class="ad-empty">Nothing to show yet</div>' }
  function adToday() {
    rpc('admin_today').then(function (t) {
      var box = $('#ov_today'); if (!box) return
      var hrs = {}; (t.by_hour || []).forEach(function (x) { hrs[x.h] = +x.q }); var mx = Math.max.apply(null, [1].concat(Object.keys(hrs).map(function (k) { return hrs[k] })))
      var bars = ''; for (var hh = 7; hh <= 23; hh++) bars += '<div title="' + (hh % 12 || 12) + (hh < 12 ? 'am' : 'pm') + ': ' + (hrs[hh] || 0) + ' questions"><i style="height:' + Math.round(100 * (hrs[hh] || 0) / mx) + '%"></i><span>' + (hh % 3 === 0 ? (hh % 12 || 12) + (hh < 12 ? 'a' : 'p') : '') + '</span></div>'
      box.innerHTML = '<div class="ad-card ov-today"><div class="ad-ct"><h2>Today</h2><span>' + new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }) + '</span></div><div class="ov-t"><div class="ov-big"><b>' + (+t.questions).toLocaleString() + '</b><span>questions answered today</span><small>' + (+t.finished_q) + ' in finished tests + ' + (+t.in_progress_q) + ' in tests still in progress</small></div>' +
        '<div class="ov-mini"><div><b>' + t.tests + '</b><span>tests finished</span></div><div><b>' + t.students + '</b><span>students practicing</span></div><div><b>' + (t.correct_pct == null ? '-' : t.correct_pct + '%') + '</b><span>correct (finished tests)</span></div><div><b>' + t.rewards + '</b><span>Rockets won</span></div></div>' +
        '<div class="ov-hours" title="Questions in finished tests, by hour">' + bars + '</div></div>' + ((t.top || []).length ? '<div class="ov-top">Most questions today: ' + t.top.slice(0, 5).map(function (x) { return '<span><b>' + esc(x.name) + '</b> ' + x.q + '</span>' }).join('') + '</div>' : '') + '</div>'
    }, function () {})
  }
  function adRewards() {
    rpc('admin_rewards').then(function (R) {
      var box = $('#ov_rewards'); if (!box) return
      var open = R.filter(function (r) { return !r.claimed_at }), done = R.filter(function (r) { return r.claimed_at })
      if (!R.length) { box.innerHTML = ''; return }
      box.innerHTML = '<div class="ad-card"><div class="ad-ct"><h2>&#128640; Rockets candy to hand out</h2><span>' + open.length + ' waiting' + (done.length ? ' &middot; ' + done.length + ' given in the last 30 days' : '') + '</span></div><div class="ad-advl">' +
        (open.length ? open.map(function (r) { return '<div class="ad-advm"><div><div class="sc-line"><b>' + esc(r.name) + '</b></div><small>won ' + ago(r.won_at) + '</small></div><button class="ad-btn pri" data-rw="' + r.id + '">Mark given</button></div>' }).join('') : '<span class="mut">Everyone has been given their candy.</span>') +
        (done.length ? '<details class="ov-done"><summary>Given recently (' + done.length + ')</summary>' + done.map(function (r) { return '<div class="ad-advm"><div><div class="sc-line"><b>' + esc(r.name) + '</b></div><small>given ' + ago(r.claimed_at) + '</small></div><button class="ad-btn" data-ru="' + r.id + '">Undo</button></div>' }).join('') + '</details>' : '') + '</div></div>'
      box.querySelectorAll('[data-rw]').forEach(function (b) { b.onclick = function () { b.disabled = true; rpc('admin_claim_reward', { p_id: +b.dataset.rw, p_claimed: true }).then(function () { toast('Marked as given'); adRewards() }, function (e) { b.disabled = false; toast(e.msg) }) } })
      box.querySelectorAll('[data-ru]').forEach(function (b) { b.onclick = function () { rpc('admin_claim_reward', { p_id: +b.dataset.ru, p_claimed: false }).then(adRewards) } })
    }, function () {})
  }
  function adOverview() {
    var o = adm.ov, S = adm.rows, n = S.length || 1
    var cnt = { Active: 0, Slipping: 0, Inactive: 0, 'Not started': 0, Invited: 0, 'In progress': 0 }
    S.forEach(function (r) { cnt[sStatus(r)[0]]++ })
    var part = adm.prog.reduce(function (a, p) { return a + p.answered / p.total }, 0)
    var html = '<div id="ov_today"></div><div id="ov_rewards"></div><div class="ad-kpis">' +
      kpi('Students', o.students, o.never_signed_in + ' haven\'t signed in yet') +
      kpi('Active this week', o.active7, Math.round(100 * o.active7 / n) + '% of students', o.active7 / n >= .5 ? 'good' : '') +
      kpi('Exams completed', num1(o.tests + part), o.tests + ' finished + ' + num1(part) + ' partial') +
      kpi('Average score', o.avg == null ? '-' : o.avg + '%', (o.outliers ? o.outliers + ' outlier test' + (o.outliers === 1 ? '' : 's') + ' excluded' : o.questions + ' questions answered'), o.avg != null && o.avg >= 70 ? 'good' : o.avg != null && o.avg < 50 ? 'bad' : '') +
      kpi('Avg time per test', o.tests ? dur(o.avg_seconds) : '-', 'of 70 minutes') + '</div>'
    var ina = S.filter(function (s) { var t = sStatus(s)[0]; return t === 'Slipping' || t === 'Inactive' || t === 'Not started' || t === 'Invited' }).sort(function (a, b) { return (a.last_test ? Date.parse(a.last_test) : 0) - (b.last_test ? Date.parse(b.last_test) : 0) })
    var attn = ina.length ? '<ul class="ad-list">' + ina.slice(0, 7).map(function (s) { return '<li data-o="' + esc(s.email) + '">' + avatar(s.name) + '<div><b>' + esc(s.name) + '</b><small>' + (s.last_test ? 'Last test ' + ago(s.last_test) : (s.last_sign_in ? 'Signed in but no tests yet' : 'Has not signed in')) + '</small></div>' + badge(s) + '</li>' }).join('') + '</ul><button class="ad-btn" id="ad_cp">Copy ' + ina.length + ' email' + (ina.length > 1 ? 's' : '') + ' to remind them</button>' : '<div class="ad-empty">Everyone is on track</div>'
    var fun = [['Accounts', S.length, '#94a3b8'], ['Signed in', S.length - o.never_signed_in, '#60a5fa'], ['Took a test', S.length - o.never_tested, '#2563eb']]
    var dsum = (o.dist.b0 + o.dist.b50 + o.dist.b70 + o.dist.b85) || 1
    var segs = [['Under 50%', o.dist.b0, '#ef4444'], ['50-69%', o.dist.b50, '#f59e0b'], ['70-84%', o.dist.b70, '#22c55e'], ['85%+', o.dist.b85, '#2563eb']]
    var ar = o.areas.slice().sort(function (a, b) { return (a.seen - a.wrong) / a.seen - (b.seen - b.wrong) / b.seen })
    var low = o.exams.filter(function (e) { return e.n >= 2 }).sort(function (a, b) { return a.avg - b.avg }).slice(0, 6)
    html += '<div class="ad-grid g2">' +
      card('Tests per day', chDaily(o.daily), 'last 14 days') +
      card('Needs attention', attn, 'no test in 7+ days') + '</div>' +
      card('Exams in progress', adm.prog.length ? table(['Student', 'Exam', 'Done', 'Last answered'], adm.prog.slice(0, 10).map(function (p) { var q = Math.round(100 * p.answered / p.total); return [esc(p.name), esc(p.exam), '<div class="ad-mini"><div class="ad-mt"><i style="width:' + q + '%;background:#2563eb"></i></div><b>' + p.answered + '/' + p.total + '</b></div>', ago(p.updated_at)] })) : '<div class="ad-empty">Nobody is partway through an exam right now</div>', 'started but not submitted') +
      '<div class="ad-grid g3">' +
      card('Engagement', chDonut([{ l: 'Active', n: cnt.Active, c: '#22c55e' }, { l: 'Slipping', n: cnt.Slipping, c: '#f59e0b' }, { l: 'Inactive', n: cnt.Inactive, c: '#ef4444' }, { l: 'In progress', n: cnt['In progress'], c: '#60a5fa' }, { l: 'Not started', n: cnt['Not started'] + cnt.Invited, c: '#cbd5e1' }]), 'by last test') +
      card('Sign-up funnel', hbars(fun.map(function (f) { return { label: f[0], v: 100 * f[1] / n, right: f[1], c: f[2] } })), '') +
      card('Score spread', '<div class="ad-stack">' + segs.map(function (s) { return s[1] ? '<div style="flex:' + s[1] + ';background:' + s[2] + '" title="' + s[0] + ': ' + s[1] + '"></div>' : '' }).join('') + '</div><ul class="ad-leg">' + segs.map(function (s) { return '<li><i style="background:' + s[2] + '"></i>' + s[0] + '<b>' + s[1] + '</b></li>' }).join('') + '</ul>', 'all tests') + '</div>' +
      '<div class="ad-grid g2">' +
      card('Topic accuracy', heat(ar), 'weakest first') +
      card('Performance indicators missed most', hbars(o.pis.slice(0, 8).map(function (p) { return { label: (p.pi || 'No PI') + (p.txt ? ' - ' + p.txt : ''), title: p.pi + ' ' + p.txt, v: 100 * p.wrong / p.seen, right: p.wrong + '/' + p.seen + ' wrong', c: '#ef4444' } })), 'what to teach next') + '</div>' +
      '<div class="ad-grid g2">' +
      card('Questions missed most', o.qs.length ? '<ol class="ad-qs">' + o.qs.slice(0, 6).map(function (q) { return '<li><span>' + esc(q.q) + '...</span><b>' + q.n + 'x</b></li>' }).join('') + '</ol>' : '<div class="ad-empty">Nothing to show yet</div>', 'across all students') +
      card('Hardest exams', table(['Exam', 'Taken', 'Avg'], low.map(function (e) { return [esc(e.name), e.n, '<b>' + e.avg + '%</b>'] })), 'taken 2+ times') + '</div>' +
      '<div class="ad-grid g2">' +
      card('Top students', table(['Student', 'Tests', 'Avg'], o.top.map(function (t) { return [esc(t.name), t.n, '<b>' + t.avg + '%</b>'] })), '2+ tests') +
      card('Recent activity', table(['Student', 'Exam', 'Score', 'When'], o.recent.slice(0, 6).map(function (r) { var p = Math.round(100 * r.score / r.total); return [esc(r.student), esc(r.name), '<span class="ad-pct ' + (p >= 70 ? 'g' : p >= 50 ? 'a' : 'r') + '">' + p + '%</span>', ago(r.taken_at)] })), '') + '</div>'
    $('#ad_c').innerHTML = html
    adToday(); adRewards()
    main.querySelectorAll('[data-o]').forEach(function (li) { li.onclick = function () { adOpen(li.dataset.o) } })
    if ($('#ad_cp')) $('#ad_cp').onclick = function () { copyText(ina.map(function (s) { return s.email }).join(', ')).then(function () { toast('Emails copied') }) }
  }
  function adStudents() {
    var cnt = { all: adm.rows.length, Active: 0, Slipping: 0, Inactive: 0, Start: 0, 'In progress': 0 }
    adm.rows.forEach(function (r) { var s = sStatus(r)[0]; if (s === 'Not started' || s === 'Invited') cnt.Start++; else cnt[s]++; if (r.tests && partials(r.email).length) cnt['In progress']++ })
    var chips = [['all', 'All', cnt.all], ['Active', 'Active', cnt.Active], ['Slipping', 'Slipping', cnt.Slipping], ['Inactive', 'Inactive', cnt.Inactive], ['Part', 'Mid-exam', adm.rows.filter(function (r) { return partials(r.email).length }).length], ['Flag', '\u2691 Flagged', adm.rows.filter(function (r) { return flagsOf(r.email).length }).length], ['Start', 'Not started', cnt.Start]]
    $('#ad_c').innerHTML = '<div class="ad-card flush"><div class="ad-tool"><input id="ad_q" class="ad-search" placeholder="Search students" value="' + esc(adm.q) + '"><div class="ad-chips">' +
      chips.map(function (c) { return '<button data-f="' + c[0] + '" class="' + (adm.f === c[0] ? 'on' : '') + '">' + c[1] + ' <span>' + c[2] + '</span></button>' }).join('') + '</div><button class="ad-btn" id="ad_csv">Export CSV</button></div>' +
      '<div id="ad_bulk" class="ad-bulk" hidden></div><div id="ad_tbl"></div></div>'
    $('#ad_q').oninput = function () { adm.q = this.value; adTable() }
    main.querySelectorAll('[data-f]').forEach(function (b) { b.onclick = function () { adm.f = b.dataset.f; main.querySelectorAll('[data-f]').forEach(function (x) { x.classList.toggle('on', x === b) }); adTable() } })
    $('#ad_csv').onclick = function () {
      var q = function (x) { return '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"' }
      download('students.csv', 'Name,Email,Status,Exams completed,Finished tests,Average %,Best %,Last test,Last sign in\n' + adm.view.map(function (r) { return [r.name, r.email, sStatus(r)[0], num1(examsDone(r)), r.tests, r.avg, r.best, r.last_test || '', r.last_sign_in || ''].map(q).join(',') }).join('\n'), 'text/csv')
    }
    adTable()
  }
  function adBulk() {
    var l = Object.keys(adm.sel).filter(function (e) { return adm.sel[e] }), b = $('#ad_bulk'); if (!b) return
    b.hidden = !l.length
    if (!l.length) return
    b.innerHTML = '<b>' + l.length + ' selected</b><button class="ad-btn pri" id="b_grp">Create group</button><button class="ad-btn" id="b_pool">Save as pool</button><button class="ad-btn" id="b_case">Assign case</button><button class="ad-btn" id="b_cp">Copy emails</button><button class="ad-btn" id="b_pw">Reset password</button><button class="ad-btn danger" id="b_rm">Remove</button><button class="ad-btn" id="b_x">Clear</button>'
    var each = function (fn) { return l.reduce(function (p, e) { return p.then(function () { return fn(e) }) }, Promise.resolve()) }
    $('#b_x').onclick = function () { adm.sel = {}; adTable() }
    $('#b_grp').onclick = function () { adGroupEdit(null, l) }
    $('#b_pool').onclick = function () { adModal({ title: 'Save pool', text: l.length + ' student' + (l.length === 1 ? '' : 's') + ' will be saved so you can reuse them when building groups.', input: '', ok: 'Save pool' }).then(function (n) { if (!n || !n.trim()) return; rpc('admin_save_pool', { p_id: null, p_name: n, p_note: '', p_emails: l }).then(function () { return adLoad() }).then(function () { adm.sel = {}; adTable(); toast('Pool saved') }, function (e) { toast(e.msg) }) }) }
    $('#b_case').onclick = function () { var evs = {}; l.forEach(function (e) { var v = evOf(e); if (v) evs[v] = 1 }); var k2 = Object.keys(evs); adCasePicker(l, k2.length === 1 ? k2[0] : '') }
    $('#b_cp').onclick = function () { copyText(l.join(', ')).then(function () { toast('Emails copied') }) }
    $('#b_pw').onclick = function () { adModal({ title: 'Reset password for ' + l.length + ' student' + (l.length > 1 ? 's' : ''), text: 'They will sign in with this new password.', input: '48onDECA', ok: 'Reset password' }).then(function (p) { if (!p) return; each(function (e) { return rpc('admin_set_password', { p_email: e, p_password: p }) }).then(function () { toast('Password changed') }, function (e) { toast(e.msg) }) }) }
    $('#b_rm').onclick = function () { adModal({ title: 'Remove ' + l.length + ' student' + (l.length > 1 ? 's' : '') + '?', text: 'Their accounts and all saved tests will be deleted. This cannot be undone.', ok: 'Remove', danger: true }).then(function (y) { if (!y) return; each(function (e) { return rpc('admin_remove_student', { p_email: e }) }).then(function () { adm.sel = {}; return adLoad() }).then(adDraw).then(function () { toast('Removed') }, function (e) { toast(e.msg) }) }) }
  }
  function exCell(r) {
    var ps = partials(r.email), tip = ps.map(function (p) { return p.exam + ': ' + p.answered + '/' + p.total + ' answered' }).join('\n')
    return '<b>' + num1(examsDone(r)) + '</b>' + (ps.length ? ' <span class="ad-badge blue" title="' + esc(tip) + '">+' + num1(partialSum(r.email)) + ' partial</span>' : '')
  }
  function adTable() {
    var q = adm.q.toLowerCase(), k = adm.k
    var rows = adm.rows.filter(function (r) {
      if (q && (r.name + ' ' + r.email).toLowerCase().indexOf(q) < 0) return false
      var s = sStatus(r)[0]
      if (adm.f === 'Part') return partials(r.email).length > 0
      if (adm.f === 'Flag') return flagsOf(r.email).length > 0
      return adm.f === 'all' || s === adm.f || (adm.f === 'Start' && (s === 'Not started' || s === 'Invited'))
    })
    var val = function (r) { if (k === 'exams') return examsDone(r); var v = r[k]; if (k === 'name') return String(v || '').toLowerCase(); if (k === 'last_test' || k === 'last_sign_in') return v ? Date.parse(v) : 0; return v == null ? -1 : +v }
    rows.sort(function (a, b) { var x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * adm.dir })
    adm.view = rows
    var th = function (key, label) { return '<th data-k="' + key + '" class="s">' + label + (adm.k === key ? (adm.dir > 0 ? ' &#9650;' : ' &#9660;') : '') + '</th>' }
    var allOn = rows.length && rows.every(function (r) { return adm.sel[r.email] })
    $('#ad_tbl').innerHTML = rows.length ? '<table class="ad-t big"><thead><tr><th class="c"><input type="checkbox" id="ad_all"' + (allOn ? ' checked' : '') + '></th>' + th('name', 'Student') + '<th>Status</th>' + th('exams', 'Exams completed') + th('avg', 'Average') + th('best', 'Best') + th('last_test', 'Last test') + th('last_sign_in', 'Last sign in') + '</tr></thead><tbody>' +
      rows.map(function (r, i) {
        var p = r.avg == null ? null : Math.round(r.avg)
        return '<tr data-r="' + i + '"><td class="c"><input type="checkbox" data-s="' + i + '"' + (adm.sel[r.email] ? ' checked' : '') + '></td><td><div class="ad-who">' + avatar(r.name) + '<div><b>' + esc(r.name) + '</b><small>' + esc(r.email) + '</small><small>' + evLine(r.email) + '</small></div></div></td><td>' + badge(r) + flagBadge(r.email) + '</td><td>' + exCell(r) + '</td><td>' + (p == null ? '<span class="mut">-</span>' : '<div class="ad-mini"><div class="ad-mt"><i style="width:' + p + '%;background:' + (p >= 70 ? '#22c55e' : p >= 50 ? '#f59e0b' : '#ef4444') + '"></i></div><b>' + p + '%</b></div>') + '</td><td>' + (r.best == null ? '<span class="mut">-</span>' : Math.round(r.best) + '%') + '</td><td>' + (r.last_test ? ago(r.last_test) : '<span class="mut">never</span>') + '</td><td>' + (r.last_sign_in ? ago(r.last_sign_in) : '<span class="mut">never</span>') + '</td></tr>'
      }).join('') + '</tbody></table>' : '<div class="ad-empty pad">' + (adm.rows.length ? 'No students match.' : 'No students yet. Add some from the Add students tab.') + '</div>'
    var t = $('#ad_tbl')
    t.querySelectorAll('th[data-k]').forEach(function (h2) { h2.onclick = function () { if (adm.k === h2.dataset.k) adm.dir = -adm.dir; else { adm.k = h2.dataset.k; adm.dir = adm.k === 'name' ? 1 : -1 } adTable() } })
    if ($('#ad_all')) $('#ad_all').onchange = function () { var on = this.checked; rows.forEach(function (r) { adm.sel[r.email] = on }); adTable() }
    t.querySelectorAll('[data-s]').forEach(function (c) { c.onclick = function (e) { e.stopPropagation() }; c.onchange = function () { adm.sel[rows[+c.dataset.s].email] = c.checked; adBulk(); var a = $('#ad_all'); if (a) a.checked = rows.every(function (r) { return adm.sel[r.email] }) } })
    t.querySelectorAll('tr[data-r]').forEach(function (tr) { tr.onclick = function () { adOpen(rows[+tr.dataset.r].email) } })
    adBulk()
  }
  function adOpen(email) {
    var old = main.querySelector('.ad-drawer'); if (old) old.remove()
    var d = document.createElement('div'); d.className = 'ad-drawer'; d.innerHTML = '<div class="ad-dp"><div class="ad-load">Loading...</div></div>'
    shell().appendChild(d)
    var close = function () { d.remove() }
    d.onclick = function (e) { if (e.target === d) close() }
    rpc('admin_student_detail', { p_email: email }).then(function (x) {
      var p = x.profile, T = x.tests, sc = 0, den = 0, secs = 0, best = 0, ps = partials(email), mine = adm.groups.filter(function (g) { return g.members.some(function (m) { return m.email === email }) })
      var nOut = 0; T.forEach(function (t) { if (t.outlier) { nOut++; return } sc += t.score; den += t.total; secs += t.seconds || 0; best = Math.max(best, Math.round(100 * t.score / t.total)) })
      var row = adm.rows.filter(function (r) { return r.email === email })[0] || { email: email, tests: T.length, last_test: T[0] && T[0].taken_at, last_sign_in: p.last_sign_in }
      d.querySelector('.ad-dp').innerHTML = '<div class="ad-dh">' + avatar(p.name, true) + '<div><h2>' + esc(p.name) + '</h2><small>' + esc(p.email) + ' &middot; joined ' + new Date(p.created).toLocaleDateString() + '</small></div><button class="ad-x" id="dp_x">&times;</button></div>' +
        '<div class="ad-kpis four">' + kpi('Exams completed', num1(T.length + partialSum(email)), badge(row)) + kpi('Average', den ? Math.round(100 * sc / den) + '%' : '-', nOut ? nOut + ' outlier' + (nOut === 1 ? '' : 's') + ' excluded' : 'finished tests') + kpi('Best', T.length ? best + '%' : '-', 'single test') + kpi('Avg time', T.length ? dur(secs / T.length) : '-', 'per test') + '</div>' +
        card('Rockets reward', '<div id="ad_rw" data-email="' + esc(email) + '"><p class="ad-note">Loading...</p></div>', '') +
        (flagsOf(email).length ? card('Flagged tests', '<div class="ad-advl">' + flagsOf(email).map(function (f) {
          var why = [f.fast, f.lookup, f.tab].filter(Boolean).map(function (t) { return '<span class="fl-why">' + esc(t) + '</span>' }).join('')
          return '<div class="ad-advm fl-row"><div><b>' + esc(f.exam) + '</b>' + why + '<small>' + (f.retake ? 'retake within a day &middot; ' : '') + ago(f.taken_at) + (f.blocking ? ' &middot; <b class="fl-block">blocking Rockets candy</b>' : '') + '</small></div>' +
            '<div class="fl-act"><span class="ad-badge ' + (f.kind === 'tab' ? 'amber' : 'red') + '">' + Math.round(100 * f.score / f.total) + '%</span><button class="ad-btn sm" data-flagok="' + f.id + '" data-email="' + esc(email) + '">Looks fine</button></div></div>' }).join('') +
          '</div><p class="ad-note" style="margin-top:8px">Each test is compared with this student\'s own usual pace. A test is flagged if it\'s 80%+ and much faster than their usual pace (or under 12 sec/question), shows the look-up pattern on 3+ questions (left the tab, came back and answered within seconds), or they left the exam tab 5+ times or for 3+ minutes. Retakes within a day don\'t count. Only their most recent first attempt can block Rockets candy, so one normal test makes them eligible again. Look-up questions can never win.</p>', '') : '') +
        '<div id="dp_cases"></div>' + (mine.length ? '<div class="ad-card"><div class="ad-ct"><h2>Groups</h2></div>' + mine.map(function (g) { return '<span class="ad-badge blue">' + esc(g.name) + '</span> ' }).join('') + '</div>' : '') +
        (ps.length ? card('In progress', table(['Exam', 'Answered', 'Last answered'], ps.map(function (q) { return [esc(q.exam), q.answered + '/' + q.total + ' (' + Math.round(100 * q.answered / q.total) + '%)', ago(q.updated_at)] })), 'counts as ' + num1(partialSum(email)) + ' exam' + (partialSum(email) === 1 ? '' : 's')) : '') +
        card('Score trend', chTrend(T.filter(function (t) { return !t.outlier })), 'oldest to newest, outliers excluded') +
        card('Weakest topics', heat(x.areas.slice().sort(function (a, b) { return (a.seen - a.wrong) / a.seen - (b.seen - b.wrong) / b.seen }).slice(0, 8)), '') +
        card('PIs to work on', hbars(x.pis.slice(0, 6).map(function (q) { return { label: (q.pi || 'No PI') + (q.txt ? ' - ' + q.txt : ''), v: 100 * q.wrong / q.seen, right: q.wrong + '/' + q.seen, c: '#ef4444' } })), '') +
        card('Test history', table(['Exam', 'Score', 'Time', 'When'], T.slice(0, 15).map(function (t) { var q = Math.round(100 * t.score / t.total); return [esc(t.name) + (t.outlier ? ' <span class="ad-badge" title="Not counted in averages or weaknesses">Excluded: ' + esc(t.outlier_reason) + '</span>' : ''), '<span class="ad-pct ' + (q >= 70 ? 'g' : q >= 50 ? 'a' : 'r') + '"' + (t.outlier ? ' style="opacity:.45"' : '') + '>' + q + '%</span>', dur(t.seconds), ago(t.taken_at)] })), T.length > 15 ? 'latest 15 of ' + T.length : '') +
        '<div class="ad-card"><div class="ad-ct"><h2>Manage</h2></div><div class="ad-row"><button class="ad-btn" id="dp_ren">Rename</button><button class="ad-btn" id="dp_pw">Reset password</button><button class="ad-btn" id="dp_cp">Copy email</button><button class="ad-btn" id="dp_ev">Set event</button></div><div class="ad-row" style="margin-top:8px"><button class="ad-btn danger" id="dp_clr">Clear test history</button><button class="ad-btn danger" id="dp_rm">Remove student</button></div></div>'
      if ($('#dp_cases')) adCaseCard(email, x, $('#dp_cases'))
      adRewardCard(email)
      var refresh = function () { return adLoad().then(function () { if (adm.tab === 'students') adTable(); else adDraw(); adOpen(email) }) }
      $('#dp_x').onclick = close
      $('#dp_ev').onclick = function () { adModal({ title: 'DECA event for ' + p.name, text: 'Event code, e.g. HRM, RMS, ACT. Used for exam topics and to match practice cases. Leave blank to clear.', input: evOf(email), ok: 'Save' }).then(function (v) { if (v == null) return; rpc('admin_set_event', { p_email: email, p_event: v.trim().toUpperCase() }).then(function () { toast('Event saved'); return refresh() }, function (e) { toast(e.msg) }) }) }
      $('#dp_cp').onclick = function () { copyText(email).then(function () { toast('Email copied') }) }
      $('#dp_ren').onclick = function () { adModal({ title: 'Rename student', input: p.name, ok: 'Save' }).then(function (n) { if (!n || !n.trim()) return; rpc('admin_update_student', { p_email: email, p_name: n, p_school: p.school || SCHOOL }).then(function () { toast('Renamed'); return refresh() }, function (e) { toast(e.msg) }) }) }
      $('#dp_pw').onclick = function () { adModal({ title: 'Reset password', text: 'New password for ' + p.name, input: '48onDECA', ok: 'Reset password' }).then(function (n) { if (!n) return; rpc('admin_set_password', { p_email: email, p_password: n }).then(function () { toast('Password changed') }, function (e) { toast(e.msg) }) }) }
      $('#dp_clr').onclick = function () { adModal({ title: 'Clear test history?', text: 'All ' + T.length + ' saved tests for ' + p.name + ' will be deleted. This cannot be undone.', ok: 'Clear history', danger: true }).then(function (y) { if (!y) return; rpc('admin_clear_history', { p_email: email }).then(function () { toast('History cleared'); return refresh() }, function (e) { toast(e.msg) }) }) }
      $('#dp_rm').onclick = function () { adModal({ title: 'Remove ' + p.name + '?', text: 'Their account and all saved tests will be deleted. This cannot be undone.', ok: 'Remove student', danger: true }).then(function (y) { if (!y) return; rpc('admin_remove_student', { p_email: email }).then(function () { close(); return adLoad() }).then(adDraw).then(function () { toast('Student removed') }, function (e) { toast(e.msg) }) }) }
    }).catch(function (e) { d.querySelector('.ad-dp').innerHTML = '<div class="ad-card">Could not load: ' + esc(e && e.msg || 'error') + '</div>' })
  }
  // ----- groups -----
  function weakOf(w) { return (w.areas || []).filter(function (a) { return a.seen >= 5 }).map(function (a) { return { area: a.area, acc: (a.seen - a.wrong) / a.seen, seen: a.seen } }).filter(function (a) { return a.acc < .7 }).sort(function (a, b) { return a.acc - b.acc }).slice(0, 2) }
  function suggest() {
    var W = adm.weak || [], byArea = {}, byPi = {}
    W.forEach(function (w) {
      weakOf(w).forEach(function (a) { (byArea[a.area] = byArea[a.area] || []).push({ email: w.email, name: w.name, acc: a.acc }) })
      ;(w.pis || []).filter(function (p) { return p.wrong >= 2 }).slice(0, 3).forEach(function (p) { (byPi[p.pi] = byPi[p.pi] || { txt: p.txt, m: [] }).m.push({ email: w.email, name: w.name, acc: (p.seen - p.wrong) / p.seen }) })
    })
    var out = []
    Object.keys(byArea).forEach(function (k) { if (byArea[k].length >= 2) out.push({ kind: 'Topic', title: 'Weak in ' + k, note: 'Students scoring under 70% in ' + k + '.', m: byArea[k] }) })
    Object.keys(byPi).forEach(function (k) { if (byPi[k].m.length >= 2) out.push({ kind: 'PI', title: 'Struggling with ' + k, note: k + ' - ' + (byPi[k].txt || '') + ' (missed 2+ times).', m: byPi[k].m }) })
    return out.sort(function (a, b) { return b.m.length - a.m.length }).slice(0, 8)
  }
  function groupWeak(g) {
    var em = {}; g.members.forEach(function (m) { em[m.email] = 1 })
    var agg = {}; (adm.weak || []).forEach(function (w) { if (!em[w.email]) return; (w.areas || []).forEach(function (a) { var x = agg[a.area] = agg[a.area] || { seen: 0, wrong: 0 }; x.seen += a.seen; x.wrong += a.wrong }) })
    return Object.keys(agg).filter(function (k) { return agg[k].seen >= 5 }).map(function (k) { return { area: k, acc: (agg[k].seen - agg[k].wrong) / agg[k].seen } }).sort(function (a, b) { return a.acc - b.acc }).slice(0, 3)
  }
  function adGroups() {
    var go = function () {
      var sug = suggest()
      var html = '<div id="gb"></div><div class="ad-row" style="margin:6px 0 14px"><button class="ad-btn pri" id="g_new">New group</button></div>' +
        '<div class="ad-ct" style="margin:6px 0 10px"><h2>Your groups</h2><span>' + adm.groups.length + '</span></div>' +
        (adm.groups.length ? '<div class="ad-grid g2">' + adm.groups.map(function (g, i) {
          var gw = groupWeak(g)
          return '<div class="ad-card"><div class="ad-ct"><h2>' + esc(g.name) + '</h2><span>' + g.members.length + ' student' + (g.members.length === 1 ? '' : 's') + '</span></div>' + (g.note ? '<p class="ad-note">' + esc(g.note) + '</p>' : '') +
            (gw.length ? '<div class="ad-row" style="margin-bottom:10px">' + gw.map(function (a) { return '<span class="ad-badge red" title="Group accuracy">' + esc(a.area) + ' ' + Math.round(a.acc * 100) + '%</span>' }).join('') + '</div>' : '') +
            '<div class="ad-chipset">' + (g.members.length ? g.members.map(function (m) { return '<a href="#" data-o="' + esc(m.email) + '">' + avatar(m.name) + '<span>' + esc(m.name) + ' <small>' + evLine(m.email) + '</small></span></a>' }).join('') : '<span class="mut">No members</span>') + '</div>' +
            '<div class="ad-row" style="margin-top:12px"><button class="ad-btn" data-ge="' + i + '">Edit</button><button class="ad-btn" data-c="' + i + '">Copy emails</button><button class="ad-btn danger" data-d="' + i + '">Delete</button></div></div>'
        }).join('') + '</div>' : '<div class="ad-card"><div class="ad-empty">No groups yet. Create one, or use a suggestion below.</div></div>') +
        '<div class="ad-ct" style="margin:22px 0 10px"><h2>Suggested groups</h2><span>students with similar weaknesses</span></div>' +
        (sug.length ? '<div class="ad-grid g2">' + sug.map(function (s, i) {
          return '<div class="ad-card"><div class="ad-ct"><h2>' + esc(s.title) + '</h2><span class="ad-badge ' + (s.kind === 'Topic' ? 'amber' : 'blue') + '">' + s.kind + '</span></div><p class="ad-note">' + esc(s.note) + '</p><div class="ad-chipset">' + s.m.map(function (m) { return '<a href="#" data-o="' + esc(m.email) + '">' + avatar(m.name) + '<span>' + esc(m.name) + ' <small>' + Math.round(m.acc * 100) + '%</small></span></a>' }).join('') + '</div><div class="ad-row" style="margin-top:12px"><button class="ad-btn pri" data-s="' + i + '">Create group</button></div></div>'
        }).join('') + '</div>' : '<div class="ad-card"><div class="ad-empty">Not enough data yet. Suggestions appear once at least two students have finished tests and share a weak topic (under 70% with 5+ questions seen).</div></div>')
      $('#ad_c').innerHTML = html
      adBuilder()
      main.querySelectorAll('[data-o]').forEach(function (a) { a.onclick = function (ev) { ev.preventDefault(); adOpen(a.dataset.o) } })
      $('#g_new').onclick = function () { adGroupEdit(null, []) }
      main.querySelectorAll('[data-ge]').forEach(function (b) { b.onclick = function () { var g = adm.groups[+b.dataset.ge]; adGroupEdit(g, g.members.map(function (m) { return m.email })) } })
      main.querySelectorAll('[data-c]').forEach(function (b) { b.onclick = function () { copyText(adm.groups[+b.dataset.c].members.map(function (m) { return m.email }).join(', ')).then(function () { toast('Emails copied') }) } })
      main.querySelectorAll('[data-d]').forEach(function (b) { b.onclick = function () { var g = adm.groups[+b.dataset.d]; adModal({ title: 'Delete "' + g.name + '"?', text: 'The students are not affected, only the group is removed.', ok: 'Delete group', danger: true }).then(function (y) { if (!y) return; rpc('admin_delete_group', { p_id: g.id }).then(adLoad).then(adDraw).then(function () { toast('Group deleted') }, function (e) { toast(e.msg) }) }) } })
      main.querySelectorAll('[data-s]').forEach(function (b) { b.onclick = function () { var s = sug[+b.dataset.s]; adGroupEdit(null, s.m.map(function (m) { return m.email }), s.title, s.note) } })
    }
    if (adm.weak) return go()
    $('#ad_c').innerHTML = '<div class="ad-load">Working out who struggles with what...</div>'
    rpc('admin_weakness').then(function (w) { adm.weak = w; go() }).catch(function (e) { $('#ad_c').innerHTML = '<div class="ad-card">Could not load: ' + esc(e && e.msg || 'error') + '</div>' })
  }
  // ----- group builder -----
  function buildGroups(list, size) {
    var areaSet = {}; list.forEach(function (w) { (w.areas || []).forEach(function (a) { areaSet[a.area] = 1 }) })
    var A = Object.keys(areaSet), dim = Math.max(A.length, 1)
    var vec = list.map(function (w) { var m = {}; (w.areas || []).forEach(function (a) { m[a.area] = a }); return A.map(function (k) { var a = m[k]; return a ? (a.wrong + 1) / (a.seen + 2) : .5 }) })
    var D = function (i, j) { var s = 0; for (var k = 0; k < dim; k++) { var d = vec[i][k] - vec[j][k]; s += d * d } return Math.sqrt(s / dim) }
    var left = list.map(function (_, i) { return i }), groups = []
    var nearest = function (i, pool, n) { return pool.filter(function (j) { return j !== i }).sort(function (a, b) { return D(i, a) - D(i, b) }).slice(0, n) }
    while (left.length) {
      if (left.length < size) {
        if (groups.length && !(left.length === size - 1 && size > 3)) { left.forEach(function (x) { var best = 0, bd = 9; groups.forEach(function (gg, gi) { var d = gg.reduce(function (q, j) { return q + D(x, j) }, 0) / gg.length; if (d < bd) { bd = d; best = gi } }); groups[best].push(x) }) } else groups.push(left.slice())
        break
      }
      var seed = left[0], sb = 1e9
      left.forEach(function (i) { var nn = nearest(i, left, size - 1), sc = nn.reduce(function (a, j) { return a + D(i, j) }, 0); if (sc < sb) { sb = sc; seed = i } })
      var g = [seed].concat(nearest(seed, left, size - 1)); groups.push(g)
      left = left.filter(function (i) { return g.indexOf(i) < 0 })
    }
    return groups.map(function (g) {
      var tot = 0, c = 0; for (var i = 0; i < g.length; i++) for (var j = i + 1; j < g.length; j++) { tot += D(g[i], g[j]); c++ }
      var agg = {}; g.forEach(function (i) { (list[i].areas || []).forEach(function (a) { var x = agg[a.area] = agg[a.area] || { seen: 0, wrong: 0 }; x.seen += a.seen; x.wrong += a.wrong }) })
      var areas = Object.keys(agg).filter(function (k) { return agg[k].seen >= 4 }).map(function (k) { return { area: k, acc: (agg[k].seen - agg[k].wrong) / agg[k].seen } }).sort(function (a, b) { return a.acc - b.acc }).slice(0, 3)
      return { members: g.map(function (i) { return list[i] }), areas: areas, match: c ? Math.round(100 * (1 - tot / c / .5)) : 100 }
    })
  }
  function adBuilder() {
    var W = adm.weak || [], el = $('#gb'); if (!el) return
    if (!adm.poolInit) { adm.pool = {}; W.forEach(function (w) { adm.pool[w.email] = true }); adm.poolInit = true }
    var ingroup = {}; adm.groups.forEach(function (g) { g.members.forEach(function (m) { ingroup[m.email] = 1 }) })
    var hasW = {}; W.forEach(function (w) { hasW[w.email] = 1 })
    var noData = adm.rows.filter(function (r) { return !hasW[r.email] })
    el.innerHTML = '<div class="ad-card"><div class="ad-ct"><h2>Group builder</h2><span>match students with similar weaknesses</span></div><div class="ad-bgrid"><div>' +
      '<div class="ad-lbl">Students per group</div><input type="number" id="gb_n" min="2" max="12" value="' + adm.size + '" class="ad-search" style="width:90px;margin-bottom:12px">' +
      '<label class="ad-chk"><input type="checkbox" id="gb_skip"' + (adm.skipG ? ' checked' : '') + '> Skip students already in a group</label>' +
      '<button class="ad-btn pri" id="gb_go" style="margin-top:12px">Build groups</button><p class="ad-note" id="gb_cnt" style="margin-top:10px"></p></div><div>' +
      '<div class="ad-lbl">Pool <span class="mut">tick who to include</span></div><div class="ad-row" style="margin-bottom:8px"><select id="gb_sp" class="ad-search" style="width:210px"></select><button class="ad-btn" id="gb_sv">Save as pool</button><button class="ad-btn" id="gb_up" hidden>Update pool</button><button class="ad-btn danger" id="gb_dl" hidden>Delete pool</button></div><div class="ad-row" style="margin-bottom:8px"><input id="gb_q" class="ad-search" placeholder="Search" style="width:150px"><button class="ad-btn" id="gb_all">All</button><button class="ad-btn" id="gb_none">None</button><button class="ad-btn" id="gb_act">Active</button><button class="ad-btn" id="gb_inv">Invert</button></div><div class="ad-pick" id="gb_l"></div></div></div><div id="gb_res"></div></div>'
    var inPool = function () { return W.filter(function (w) { return adm.pool[w.email] && !(adm.skipG && ingroup[w.email]) }) }
    var cnt = function () { var n = inPool().length; $('#gb_cnt').textContent = n + ' student' + (n === 1 ? '' : 's') + ' in the pool' + (n >= adm.size ? ' - about ' + Math.max(1, Math.floor(n / adm.size)) + ' group' + (Math.floor(n / adm.size) === 1 ? '' : 's') : '') }
    var vis = function () { var q = $('#gb_q').value.toLowerCase(); return W.filter(function (w) { return !q || (w.name + ' ' + w.email).toLowerCase().indexOf(q) >= 0 }) }
    var draw = function () {
      var v = vis()
      $('#gb_l').innerHTML = v.map(function (w) { return '<label><input type="checkbox" data-e="' + esc(w.email) + '"' + (adm.pool[w.email] ? ' checked' : '') + '>' + avatar(w.name) + '<span>' + esc(w.name) + '<small>' + esc(w.email) + (ingroup[w.email] ? ' &middot; in a group' : '') + '</small></span></label>' }).join('') +
        noData.map(function (r) { return '<label class="off"><input type="checkbox" disabled>' + avatar(r.name) + '<span>' + esc(r.name) + '<small>no finished tests yet</small></span></label>' }).join('')
      $('#gb_l').querySelectorAll('input[data-e]').forEach(function (c) { c.onchange = function () { adm.pool[c.dataset.e] = c.checked; cnt() } })
      cnt()
    }
    $('#gb_n').oninput = function () { var v = parseInt(this.value, 10); if (v >= 2 && v <= 12) { adm.size = v; cnt() } }
    $('#gb_skip').onchange = function () { adm.skipG = this.checked; cnt() }
    $('#gb_q').oninput = draw
    $('#gb_all').onclick = function () { vis().forEach(function (w) { adm.pool[w.email] = true }); draw() }
    $('#gb_none').onclick = function () { vis().forEach(function (w) { adm.pool[w.email] = false }); draw() }
    $('#gb_inv').onclick = function () { vis().forEach(function (w) { adm.pool[w.email] = !adm.pool[w.email] }); draw() }
    $('#gb_act').onclick = function () { var act = {}; adm.rows.forEach(function (r) { if (sStatus(r)[0] === 'Active') act[r.email] = 1 }); W.forEach(function (w) { adm.pool[w.email] = !!act[w.email] }); draw() }
    $('#gb_go').onclick = function () {
      var list = inPool(); if (list.length < 2) return toast('Pick at least 2 students for the pool')
      adm.built = buildGroups(list, adm.size); showBuilt()
    }
    var showBuilt = function () {
      var B = adm.built, r = $('#gb_res'); if (!B) return
      r.innerHTML = '<div class="ad-ct" style="margin:18px 0 10px"><h2>' + B.length + ' group' + (B.length === 1 ? '' : 's') + ' of ' + adm.size + '</h2><button class="ad-btn pri" id="gb_saveall">Save all groups</button></div><div class="ad-grid g2">' + B.map(function (g, i) {
        return '<div class="ad-card"><div class="ad-ct"><h2>Group ' + (i + 1) + (g.members.length !== adm.size ? ' <small class="mut">(' + g.members.length + ' students)</small>' : '') + '</h2><span class="ad-badge ' + (g.match >= 75 ? 'green' : g.match >= 55 ? 'amber' : 'gray') + '">' + g.match + '% match</span></div>' +
          '<div class="ad-row" style="margin-bottom:10px">' + (g.areas.length ? g.areas.map(function (a) { return '<span class="ad-badge red">' + esc(a.area) + ' ' + Math.round(a.acc * 100) + '%</span>' }).join('') : '<span class="mut">Not enough shared data</span>') + '</div>' +
          '<div class="ad-chipset">' + g.members.map(function (m) { var wk = weakOf(m)[0]; return '<a href="#" data-o="' + esc(m.email) + '">' + avatar(m.name) + '<span>' + esc(m.name) + (wk ? ' <small>' + esc(wk.area) + ' ' + Math.round(wk.acc * 100) + '%</small>' : '') + '</span></a>' }).join('') + '</div>' +
          '<div class="ad-row" style="margin-top:12px"><button class="ad-btn" data-sv="' + i + '">Save group</button></div></div>'
      }).join('') + '</div>'
      r.querySelectorAll('[data-o]').forEach(function (a) { a.onclick = function (ev) { ev.preventDefault(); adOpen(a.dataset.o) } })
      var nm = function (g, i) { return 'Group ' + (i + 1) + (g.areas[0] ? ': ' + g.areas[0].area : '') }
      var nt = function (g) { return g.areas.length ? 'Weak in ' + g.areas.map(function (a) { return a.area }).join(', ') + '.' : '' }
      r.querySelectorAll('[data-sv]').forEach(function (b) { b.onclick = function () { var g = B[+b.dataset.sv]; adGroupEdit(null, g.members.map(function (m) { return m.email }), nm(g, +b.dataset.sv), nt(g)) } })
      $('#gb_saveall').onclick = function () {
        adModal({ title: 'Save all ' + B.length + ' groups?', text: 'Each group is saved with a name you can edit later.', ok: 'Save all' }).then(function (y) {
          if (!y) return
          B.reduce(function (p, g, i) { return p.then(function () { return rpc('admin_save_group', { p_id: null, p_name: nm(g, i), p_note: nt(g), p_emails: g.members.map(function (m) { return m.email }) }) }) }, Promise.resolve()).then(adLoad).then(function () { adm.built = null; adDraw(); toast('Groups saved') }, function (e) { toast(e.msg) })
        })
      }
    }
    var sp = $('#gb_sp'), curPool = function () { return adm.pools.filter(function (p) { return String(p.id) === String(adm.poolSel) })[0] }
    var fillSel = function () {
      sp.innerHTML = '<option value="">Custom selection</option>' + adm.pools.map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + ' (' + p.members.length + ')</option>' }).join('')
      if (!curPool()) adm.poolSel = ''
      sp.value = adm.poolSel; $('#gb_up').hidden = $('#gb_dl').hidden = !adm.poolSel
    }
    var ticked = function () { return W.filter(function (w) { return adm.pool[w.email] }).map(function (w) { return w.email }) }
    sp.onchange = function () {
      adm.poolSel = sp.value; $('#gb_up').hidden = $('#gb_dl').hidden = !adm.poolSel
      var p = curPool(); if (!p) return
      var m = {}; p.members.forEach(function (x) { m[x.email] = 1 })
      W.forEach(function (w) { adm.pool[w.email] = !!m[w.email] })
      var miss = p.members.filter(function (x) { return !hasW[x.email] }).length
      draw(); if (miss) $('#gb_cnt').textContent += ' (' + miss + ' in "' + p.name + '" ' + (miss === 1 ? 'has' : 'have') + ' no finished tests yet)'
    }
    $('#gb_sv').onclick = function () {
      var em = ticked(); if (!em.length) return toast('Tick some students first')
      adModal({ title: 'Save pool', text: em.length + ' student' + (em.length === 1 ? '' : 's') + ' will be saved so you can reuse them.', input: '', ok: 'Save pool' }).then(function (n) {
        if (!n || !n.trim()) return
        rpc('admin_save_pool', { p_id: null, p_name: n, p_note: '', p_emails: em }).then(function (id) { adm.poolSel = String(id); return adLoad() }).then(function () { adBuilder(); toast('Pool saved') }, function (e) { toast(e.msg) })
      })
    }
    $('#gb_up').onclick = function () {
      var p = curPool(); if (!p) return; var em = ticked(); if (!em.length) return toast('Tick some students first')
      rpc('admin_save_group', { p_id: p.id, p_name: p.name, p_note: p.note || '', p_emails: em }).then(adLoad).then(function () { adBuilder(); toast('Pool updated') }, function (e) { toast(e.msg) })
    }
    $('#gb_dl').onclick = function () {
      var p = curPool(); if (!p) return
      adModal({ title: 'Delete pool "' + p.name + '"?', text: 'The students are not affected, only the saved pool is removed.', ok: 'Delete pool', danger: true }).then(function (y) {
        if (!y) return; adm.poolSel = ''
        rpc('admin_delete_group', { p_id: p.id }).then(adLoad).then(function () { adBuilder(); toast('Pool deleted') }, function (e) { toast(e.msg) })
      })
    }
    fillSel()
    draw(); if (adm.built) showBuilt()
  }
  function adGroupEdit(g, emails, name, note) {
    var sel = {}; (emails || []).forEach(function (e) { sel[e] = 1 })
    var m = document.createElement('div'); m.className = 'ad-modal'
    var list = function () { var q = ($('#ge_q') ? $('#ge_q').value : '').toLowerCase(); return adm.rows.filter(function (r) { return !q || (r.name + ' ' + r.email).toLowerCase().indexOf(q) >= 0 }) }
    m.innerHTML = '<div class="ad-dlg wide"><h3>' + (g ? 'Edit group' : 'New group') + '</h3><label class="ad-f">Group name<input id="ge_n" value="' + esc(g ? g.name : name || '') + '" placeholder="e.g. Finance review"></label><label class="ad-f">Note (optional)<input id="ge_t" value="' + esc(g ? g.note : note || '') + '" placeholder="What this group is working on"></label>' +
      '<input id="ge_q" class="ad-search" style="width:100%;margin-bottom:8px" placeholder="Search students to add or remove"><div class="ad-pick" id="ge_l"></div><div class="ad-act"><span id="ge_c" class="mut" style="margin-right:auto"></span><button class="ad-btn" id="ge_no">Cancel</button><button class="ad-btn pri" id="ge_ok">Save group</button></div></div>'
    shell().appendChild(m)
    var draw = function () {
      $('#ge_l').innerHTML = list().map(function (r) { return '<label><input type="checkbox" data-e="' + esc(r.email) + '"' + (sel[r.email] ? ' checked' : '') + '>' + avatar(r.name) + '<span>' + esc(r.name) + '<small>' + esc(r.email) + '</small></span></label>' }).join('') || '<div class="ad-empty">No students</div>'
      $('#ge_c').textContent = Object.keys(sel).length + ' selected'
      $('#ge_l').querySelectorAll('input').forEach(function (c) { c.onchange = function () { if (c.checked) sel[c.dataset.e] = 1; else delete sel[c.dataset.e]; $('#ge_c').textContent = Object.keys(sel).length + ' selected' } })
    }
    draw(); $('#ge_q').oninput = draw
    $('#ge_no').onclick = function () { m.remove() }
    m.onclick = function (e) { if (e.target === m) m.remove() }
    $('#ge_ok').onclick = function () {
      var nm = $('#ge_n').value.trim(); if (!nm) { toast('Give the group a name'); return }
      rpc('admin_save_group', { p_id: g ? g.id : null, p_name: nm, p_note: $('#ge_t').value, p_emails: Object.keys(sel) }).then(function () { m.remove(); adm.sel = {}; adm.tab = 'groups'; return adLoad() }).then(adDraw).then(function () { toast('Group saved') }, function (e) { toast(e.msg) })
    }
  }
  function adLiveRounds(box) {
    rpc('admin_rounds').then(function (L) {
      box.innerHTML = '<div class="ad-card"><div class="ad-ct"><h2>Live practice rounds</h2><span>' + L.length + ' running &middot; <a href="#" id="lr_ref">refresh</a></span></div>' + (L.length ? '<div class="ad-advl">' + L.map(function (r, i) {
        var left = r.ends ? Math.max(0, Math.round((Date.parse(r.ends) - Date.parse(r.now)) / 1000)) : null
        return '<div class="ad-advm"><div><div class="sc-line"><b>' + esc(r.side1 || '?') + '</b> <span class="sc-by">vs</span> <b>' + esc(r.side2 || 'waiting...') + '</b></div><small>' + (r.team ? 'Team case' : '1 on 1 case') + ' &middot; ' + esc(PHASE[r.phase] || r.phase) + (left != null ? ' &middot; ' + fmt(left * 1000) + ' left' : '') + '</small></div>' + (r.ends ? '<button class="ad-btn" data-sk="' + i + '">Skip timer &#9193;</button>' : '<span class="mut">no timer</span>') + '</div>'
      }).join('') + '</div>' : '<div class="ad-empty">No rounds running.</div>') + '</div>'
      var ref = box.querySelector('#lr_ref'); if (ref) ref.onclick = function (ev) { ev.preventDefault(); adLiveRounds(box) }
      box.querySelectorAll('[data-sk]').forEach(function (b) { b.onclick = function () { b.disabled = true; rpc('round_skip', { p_id: L[+b.dataset.sk].id }).then(function () { toast('Skipped'); adLiveRounds(box) }, function (e) { b.disabled = false; toast(e.msg) }) } })
    }, function (e) { box.innerHTML = '<div class="ad-card">Could not load rounds: ' + esc(e.msg || '') + '</div>' })
  }
  var adLiveT = null
  function adStudentCases() {
    clearInterval(adLiveT)
    $('#ad_c').innerHTML = '<div id="sc_live"></div><div id="sc_rest"><div class="ad-load">Loading...</div></div>'
    var live = function () { if (adm.tab !== 'scases' || !$('#sc_live')) return clearInterval(adLiveT); adLiveRounds($('#sc_live')) }
    live(); adLiveT = setInterval(live, 10000)
    rpc('admin_case_overview').then(function (o) {
      var S = o.students || [], R = o.recent || [], P = o.pairs || []
      var did = S.filter(function (x) { return +x.cases_done }), runs = S.reduce(function (a, x) { return a + (+x.runs || 0) }, 0)
      var scored = R.filter(function (r) { return r.total != null }), avg = scored.length ? Math.round(scored.reduce(function (a, r) { return a + 100 * r.total / r.max }, 0) / scored.length) : null
      var pct = function (v) { return v == null ? '<span class="mut">-</span>' : '<span class="ad-pct ' + (v >= 70 ? 'g' : v >= 50 ? 'a' : 'r') + '">' + v + '%</span>' }
      var sorted = S.slice().sort(function (a, b) { return (+b.cases_done || 0) - (+a.cases_done || 0) || String(a.name).localeCompare(b.name) })
      $('#sc_rest').innerHTML = '<div class="ad-kpis four">' + kpi('Students practicing', did.length, 'of ' + S.length + ' have done a case') + kpi('Case run-throughs', runs, 'all time') +
        kpi('Avg partner score', avg == null ? '-' : avg + '%', 'last ' + scored.length + ' scored cases', avg != null && avg >= 70 ? 'good' : avg != null && avg < 50 ? 'bad' : '') + kpi('Partnerships', P.filter(function (p) { return p.status === 'active' }).length, P.filter(function (p) { return p.status !== 'active' }).length + ' request(s) pending') + '</div>' +
        '<div class="ad-grid g2 sc-top">' + card('Partnerships', P.length ? '<div class="ad-advl">' + P.map(function (p) { return '<div class="ad-advm"><div><div class="sc-line"><b>' + esc(p.a) + '</b> &amp; <b>' + esc(p.b) + '</b></div><small>' + (p.status === 'active' ? 'partners since ' + ago(p.since) : 'request sent ' + ago(p.since)) + '</small></div>' + (p.in_round ? '<span class="ad-badge blue">In a round</span>' : p.status === 'active' ? '<span class="ad-badge green">Paired</span>' : '<span class="ad-badge gray">Pending</span>') + '</div>' }).join('') + '</div>' : '<div class="ad-empty">No partnerships right now. Partnerships end after each finished case.</div>', 'live') +
        card('Recently scored cases', R.length ? '<div class="ad-advl sc-recent">' + R.slice(0, 12).map(function (r) { var v = r.total != null ? Math.round(100 * r.total / r.max) : null; return '<div class="ad-advm"><div><div class="sc-line"><b>' + esc(r.presenter) + '</b> <span class="sc-by">judged by</span> ' + esc(r.judge) + '</div><small>' + esc(r.company || r.title) + ' &middot; ' + esc(r.title) + ' &middot; ' + ago(r.at) + (r.live ? ' &middot; live round' : '') + '</small>' + (r.comments ? '<small class="sc-fb">&ldquo;' + esc(r.comments) + '&rdquo;</small>' : '') + '</div>' + pct(v) + '</div>' }).join('') + '</div>' : '<div class="ad-empty">No scored cases yet.</div>', '') + '</div>' +
        card('Case performance by student', table(['Student', 'Partner', 'Cases done', 'Run-throughs', 'Partner score', 'Self score', 'Judged others', 'Assigned, not done', 'Last case'], sorted.map(function (x) {
          return ['<a href="#" class="ad-link" data-o="' + esc(x.email) + '">' + esc(x.name) + '</a><small class="sc-ev">' + esc(x.event || 'no event') + '</small>', x.partner ? esc(x.partner) : '<span class="mut">-</span>', +x.cases_done || '<span class="mut">0</span>', +x.runs || '<span class="mut">0</span>', pct(x.partner_avg), pct(x.self_avg), +x.judged_others || '<span class="mut">0</span>', +x.open_assigned ? '<span class="ad-badge amber">' + x.open_assigned + '</span>' : '<span class="mut">0</span>', x.last_at ? ago(x.last_at) : '<span class="mut">never</span>']
        })), 'click a name for details and to assign cases')
      main.querySelectorAll('#sc_rest [data-o]').forEach(function (a) { a.onclick = function (ev) { ev.preventDefault(); adOpen(a.dataset.o) } })
    }, function (e) { $('#sc_rest').innerHTML = '<div class="ad-card">Could not load: ' + esc(e && e.msg || 'error') + '</div>' })
  }
  function adCases() {
    $('#ad_c').innerHTML = '<div class="ad-load">Loading case library...</div>'
    Promise.all([rpc('case_facets'), rest('case_practice?select=user_id,case_id,times,practiced_at,ratings&practiced_at=not.is.null')]).then(function (r) {
      var F = r[0], P = r[1], tot = (F.events || []).reduce(function (a, e) { return a + e.n }, 0)
      var byEv = {}; adm.rows.forEach(function (s) { var e = evOf(s.email); if (e) (byEv[e] = byEv[e] || []).push(s) })
      var noCases = Object.keys(byEv).filter(function (e) { return !(F.events || []).some(function (x) { return x.code === e && x.n }) })
      $('#ad_c').innerHTML = '<div class="ad-kpis four">' + kpi('Cases', tot, (F.events || []).filter(function (e) { return e.n }).length + ' events') + kpi('Years', F.years && F.years[0] ? F.years[0] + '-' + F.years[1] : '-', 'oldest to newest') +
        kpi('Case practices', P.reduce(function (a, p) { return a + (p.times || 0) }, 0), 'logged by students') + kpi('Students practicing', Object.keys(P.reduce(function (o, p) { o[p.user_id] = 1; return o }, {})).length, 'at least one case') + '</div>' +
        (noCases.length ? '<div class="ad-card"><b>No cases yet for:</b> ' + noCases.map(function (e) { return esc(e) + ' (' + byEv[e].length + ' student' + (byEv[e].length === 1 ? '' : 's') + ')' }).join(', ') + '. These students can still browse all cases, but get no recommendations.</div>' : '') +
        '<div class="ad-card"><div class="ad-ct"><h2>Import cases</h2><span>adds new cases and updates existing ones; safe to run again</span></div><p class="ad-note">Choose the cases-library.json file. Students only need the app; nothing changes for them while this runs.</p><input type="file" id="ci_f" accept=".json,application/json"> <button class="ad-btn pri" id="ci_go">Import</button><div id="ci_msg" class="ad-note" style="margin-top:10px"></div></div>' +
        card('Cases per event', table(['Event', 'Cluster', 'Category', 'Cases', 'Your students'], (F.events || []).filter(function (e) { return e.n }).map(function (e) { return [esc(e.code) + ' <span class="mut">' + esc(e.name) + '</span>', esc(e.cluster), esc(e.category), e.n, (byEv[e.code] || []).length] })), '')
      $('#ci_go').onclick = function () {
        var f = $('#ci_f').files[0], msg = $('#ci_msg'), btn = this; if (!f) return toast('Choose the cases file first')
        var rd = new FileReader(); btn.disabled = true; msg.textContent = 'Reading file...'
        rd.onload = function () {
          var rows; try { rows = JSON.parse(rd.result); if (!Array.isArray(rows)) throw 0 } catch (e) { btn.disabled = false; msg.textContent = 'That file is not a cases JSON file.'; return }
          var done = 0, N = 100
          var next = function (i) {
            if (i >= rows.length) { btn.disabled = false; msg.textContent = 'Imported ' + done + ' cases.'; toast('Case library updated'); return adCases() }
            msg.textContent = 'Importing ' + Math.min(i + N, rows.length) + ' of ' + rows.length + '...'
            rpc('admin_import_cases', { p_rows: rows.slice(i, i + N) }).then(function (n) { done += n || 0; next(i + N) }, function (e) { btn.disabled = false; msg.textContent = 'Stopped at case ' + (i + 1) + ': ' + (e.msg || 'error') + '. Fix and import again; finished cases are kept.' })
          }
          next(0)
        }
        rd.readAsText(f)
      }
    }, function (e) { $('#ad_c').innerHTML = '<div class="ad-card">Could not load: ' + esc(e && e.msg || 'error') + '</div>' })
  }
  function adAdd() {
    var step = 1
    var steps = [['a_n', 'Enter the student\'s full name.'], ['a_e', 'Enter their email address. This is their Student ID when they sign in.'], ['a_p', 'Check the password. Everyone gets 48onDECA unless you change it. Tell the student what it is.'], ['a_add', 'Click Add student.'], ['a_res', 'Check the result. "created" means the account is ready. Give the student their email and password.'], ['a_bulk', 'To add a whole class at once, paste one student per line as Name, email, then click Add all.']]
    $('#ad_c').innerHTML = '<div class="ad-guidebar"><label class="ad-sw"><input type="checkbox" id="a_demo"' + (demoOn() ? ' checked' : '') + '><span></span> Step-by-step guide</label></div><div id="a_guide"></div>' +
      '<div class="ad-grid g2"><div class="ad-card" id="a_one"><div class="ad-ct"><h2>Add one student</h2></div>' +
      '<label class="ad-f">Full name<input id="a_n" placeholder="Jane Doe"></label><label class="ad-f">Email<input id="a_e" placeholder="jane@school.ca"></label><label class="ad-f">Password<input id="a_p" value="48onDECA"></label><p class="ad-note">School is set to ' + SCHOOL + ' automatically.</p><button class="ad-btn pri" id="a_add">Add student</button></div>' +
      '<div class="ad-card"><div class="ad-ct"><h2>Add a class</h2><span>one per line: Name, email</span></div><textarea id="a_bulk" rows="7" placeholder="Jane Doe, jane@school.ca&#10;Sam Lee, sam@school.ca"></textarea><div id="a_prev" class="ad-prev"></div><button class="ad-btn pri" id="a_bulkgo">Add all</button></div></div>' +
      '<div class="ad-card" id="a_res"><div class="ad-ct"><h2>Results</h2></div><div id="a_msg" class="ad-empty">Nothing added yet</div></div>'
    var parse = function () {
      return $('#a_bulk').value.split(/\r?\n/).map(function (l) { return l.trim() }).filter(Boolean).map(function (l) {
        var p = l.split(/[,\t;]/).map(function (x) { return x.trim() })
        if (p.length === 1 && /@/.test(p[0])) return { name: '', email: p[0], school: SCHOOL }
        if (/@/.test(p[0]) && !/@/.test(p[1] || '')) return { name: p[1] || '', email: p[0], school: SCHOOL }
        return { name: p[0], email: p[1] || '', school: SCHOOL }
      })
    }
    var okRow = function (r) { return r.name && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email) }
    $('#a_bulk').oninput = function () { var r = parse(), bad = r.filter(function (x) { return !okRow(x) }).length; $('#a_prev').innerHTML = r.length ? '<span class="ad-badge green">' + (r.length - bad) + ' ready</span>' + (bad ? ' <span class="ad-badge red">' + bad + ' need a name or valid email</span>' : '') : '' }
    var guide = function () {
      var g = $('#a_guide'); steps.forEach(function (s) { var e = $('#' + s[0]); if (e) e.classList.remove('ad-focus') })
      if (!$('#a_demo').checked) { g.innerHTML = ''; return }
      var s = steps[step - 1], el = $('#' + s[0]); el.classList.add('ad-focus')
      g.innerHTML = '<div class="ad-guide"><div class="ad-dots">' + steps.map(function (_, i) { return '<i class="' + (i < step ? 'on' : '') + '"></i>' }).join('') + '</div><div><b>Step ' + step + ' of ' + steps.length + '</b><p>' + esc(s[1]) + '</p></div><div class="ad-row"><button class="ad-btn" id="g_b"' + (step === 1 ? ' disabled' : '') + '>Back</button><button class="ad-btn pri" id="g_n">' + (step === steps.length ? 'Finish' : 'Next') + '</button></div></div>'
      if (/INPUT|TEXTAREA/.test(el.tagName)) el.focus()
      $('#g_b').onclick = function () { step--; guide() }
      $('#g_n').onclick = function () { if (step === steps.length) { $('#a_demo').checked = false; setDemo(false); step = 1 } else step++; guide() }
    }
    $('#a_demo').onchange = function () { setDemo(this.checked); step = 1; guide() }
    var send = function (rows) {
      if (!rows.length) return toast('Nothing to add')
      $('#a_msg').className = ''; $('#a_msg').textContent = 'Adding...'
      rpc('admin_add_students', { p_rows: rows, p_password: $('#a_p').value || '48onDECA' }).then(function (out) {
        $('#a_msg').innerHTML = table(['Name', 'Email', 'Result'], out.map(function (o) { return [esc(o.name), esc(o.email), '<span class="ad-badge ' + (o.status === 'created' ? 'green' : 'amber') + '">' + esc(o.status) + '</span>'] }))
        if (out.some(function (o) { return o.status === 'created' })) { $('#a_n').value = ''; $('#a_e').value = ''; $('#a_bulk').value = ''; $('#a_prev').innerHTML = ''; adLoad() }
        if ($('#a_demo').checked && step === 4) { step = 5; guide() }
      }).catch(function (e) { $('#a_msg').className = ''; $('#a_msg').innerHTML = '<span class="ad-badge red">Error</span> ' + esc(e.msg || 'could not add') })
    }
    $('#a_add').onclick = function () { send([{ name: $('#a_n').value, email: $('#a_e').value, school: SCHOOL }]) }
    $('#a_bulkgo').onclick = function () { send(parse()) }
    guide()
  }

  function showAccount() {
    clearInterval(timerId); test = null; document.body.className = ''; mark('account'); $('#leg').innerHTML = ''; setBar('My Account - Performance Review')
    topright.innerHTML = '<button id="home">Test list</button>'; $('#home').onclick = showList
    var g = agg(), H = g.H
    if (!H.length) { h('<div class="box"><h3>Performance Review</h3><div class="body">No finished tests yet. Finish a test and your results will show up here (average score, weakest PIs, most missed questions).</div></div>'); return }
    var tot = H.reduce(function (a, t) { return a + t.score }, 0), den = H.reduce(function (a, t) { return a + t.total }, 0)
    var pcts = H.map(function (t) { return Math.round(100 * t.score / t.total) })
    var best = Math.max.apply(null, pcts), last = pcts[pcts.length - 1]
    var html = '<div class="box"><h3>Performance Review - ' + esc(st.user.name) + '</h3><div class="body">' +
      '<table style="width:auto"><tr><td>Tests finished</td><td><b>' + H.length + '</b></td></tr><tr><td>Questions answered</td><td><b>' + den + '</b></td></tr>' +
      '<tr><td>Average score</td><td><b>' + Math.round(100 * tot / den) + '%</b></td></tr><tr><td>Best score</td><td><b>' + best + '%</b></td></tr><tr><td>Latest score</td><td><b>' + last + '%</b></td></tr>' +
      '<tr><td>Last 5 tests average</td><td><b>' + Math.round(pcts.slice(-5).reduce(function (a, b) { return a + b }, 0) / Math.min(5, pcts.length)) + '%</b></td></tr></table>' +
      '<p><button id="dlp">Download Performance Report</button> <button id="spc">Open PI Study Center</button> <button id="rst">Clear History</button></p></div></div>'
    html += '<div class="box"><h3>Score on each test (most recent ' + Math.min(30, H.length) + ')</h3><div class="body">' + bars(H.slice(-30).map(function (t, i) { var p = Math.round(100 * t.score / t.total); return { label: t.name, v: p, right: t.score + '/' + t.total + ' (' + p + '%)', color: p >= 70 ? '#5cb85c' : '#d9534f' } }), '#3b82f6') + '</div></div>'
    var pk = Object.keys(g.pi).filter(function (k) { return g.pi[k].w > 0 }).sort(function (a, b) { return g.pi[b].w - g.pi[a].w || g.pi[a].t - g.pi[b].t }).slice(0, 20)
    html += '<div class="box"><h3>Performance indicators you miss most</h3><div class="body">' + (pk.length ? bars(pk.map(function (k) { var p = g.pi[k]; return { label: k + (p.txt ? ' - ' + p.txt : ''), title: k + ' ' + p.txt, v: 100 * p.w / p.t, right: p.w + ' wrong of ' + p.t + ' (' + Math.round(100 * (p.t - p.w) / p.t) + '% right)', color: '#d9534f' } }), '#d9534f') : 'Nothing missed yet.') + '</div></div>'
    var ak = Object.keys(g.ar).sort(function (a, b) { return (g.ar[a].t - g.ar[a].w) / g.ar[a].t - (g.ar[b].t - g.ar[b].w) / g.ar[b].t })
    html += '<div class="box"><h3>Accuracy by topic area (weakest first)</h3><div class="body">' + bars(ak.map(function (k) { var p = g.ar[k], pc = Math.round(100 * (p.t - p.w) / p.t); return { label: k, v: pc, right: pc + '% (' + p.t + ' seen)', color: pc >= 70 ? '#5cb85c' : '#f0ad4e' } }), '#3b82f6') + '</div></div>'
    var ck = Object.keys(g.cl)
    html += '<div class="box"><h3>Average by cluster</h3><div class="body">' + bars(ck.map(function (k) { var c = g.cl[k], pc = Math.round(100 * c.s / c.t); return { label: k, v: pc, right: pc + '% (' + c.n + ' tests)' } }), '#3b82f6') + '</div></div>'
    var qk = Object.keys(g.qs).filter(function (k) { return g.qs[k].n > 1 }).sort(function (a, b) { return g.qs[b].n - g.qs[a].n }).slice(0, 15)
    if (qk.length) html += '<div class="box"><h3>Questions you keep missing</h3><div class="body">' + qk.map(function (k) { return '<div style="margin:6px 0">Missed ' + g.qs[k].n + ' times: ' + esc(g.qs[k].q) + '...</div>' }).join('') + '</div></div>'
    html += '<div class="box"><h3>My Reports</h3><div class="body"><table class="tests" style="width:100%;min-width:0"><tr><td><b>Date</b></td><td><b>Test</b></td><td><b>Score</b></td><td></td></tr>' + H.slice().reverse().slice(0, 100).map(function (a, i) { return '<tr><td>' + new Date(a.ts).toLocaleString() + '</td><td>' + esc(a.name) + '</td><td>' + a.score + '/' + a.total + ' (' + Math.round(100 * a.score / a.total) + '%)</td><td><button data-v="' + i + '">View</button> <button data-d="' + i + '">Download</button></td></tr>' }).join('') + '</table></div></div>'
    html += '<p style="font-size:13px">Your results are saved to your account.</p>'
    h(html)
    $('#dlp').onclick = function () { downloadPerf(g, pk, ak) }
    $('#spc').onclick = showStudy
    var rev = H.slice().reverse()
    var open = function (a, dl) {
      var ex = IDX.exams.filter(function (e) { return e.name === a.name })[0]
      if (!ex) { alert('This test is no longer in the question bank.'); return }
      loadFile(ex.file).then(function () { var res = { id: ex.id, name: ex.name, ts: a.ts, score: a.score, total: a.total, ans: a.ans, secs: a.secs }; dl ? downloadReport(res, rowsOf(ex.id)) : results(res) })
    }
    main.querySelectorAll('[data-v]').forEach(function (b) { b.onclick = function () { open(rev[+b.dataset.v], false) } })
    main.querySelectorAll('[data-d]').forEach(function (b) { b.onclick = function () { open(rev[+b.dataset.d], true) } })
    $('#rst').onclick = function () { if (confirm('Clear all performance history?')) { st.hist = []; save(); showAccount() } }
  }
  function downloadPerf(g, pk, ak) {
    var H = g.H, tot = H.reduce(function (a, t) { return a + t.score }, 0), den = H.reduce(function (a, t) { return a + t.total }, 0)
    var out = '<html><head><meta charset="utf-8"><title>Performance Report</title>' + RCSS + '</head><body><h1>Ontario DECA Practice - Performance Report</h1><p>' + esc(st.user.name) + ' - ' + esc(st.user.school) + '<br>' + new Date().toLocaleString() + '</p>' +
      '<p><b>Tests finished: ' + H.length + ' - Average score: ' + Math.round(100 * tot / den) + '%</b></p>' +
      '<h2>All tests</h2><table><tr><th>Date</th><th>Test</th><th>Score</th></tr>' + H.map(function (t) { return '<tr><td>' + new Date(t.ts).toLocaleString() + '</td><td>' + esc(t.name) + '</td><td>' + t.score + '/' + t.total + ' (' + Math.round(100 * t.score / t.total) + '%)</td></tr>' }).join('') + '</table>' +
      '<h2>PIs missed most</h2><table><tr><th>PI</th><th>Description</th><th>Wrong</th><th>Seen</th><th>% right</th></tr>' + pk.map(function (k) { var p = g.pi[k]; return '<tr><td>' + esc(k) + '</td><td>' + esc(p.txt) + '</td><td>' + p.w + '</td><td>' + p.t + '</td><td>' + Math.round(100 * (p.t - p.w) / p.t) + '%</td></tr>' }).join('') + '</table>' +
      '<h2>Accuracy by topic area</h2><table><tr><th>Area</th><th>% right</th><th>Seen</th></tr>' + ak.map(function (k) { var p = g.ar[k]; return '<tr><td>' + esc(k) + '</td><td>' + Math.round(100 * (p.t - p.w) / p.t) + '%</td><td>' + p.t + '</td></tr>' }).join('') + '</table></body></html>'
    download('DECA-performance-report.html', out)
  }

  // ---------- PI study ----------
  // Everything here is derived from the attempts students already save (st.hist items) plus
  // drills/flashcards that are kept on the student's own device (st.drills, st.cards).
  var DAY = 864e5, GAP = [0, 1, 3, 14], BOX = [0, 1, 3, 7, 21]
  var bank = null, bankAll = false, scf = { f: 'due', q: '' }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t } return a }
  function agoD(d) { d = Math.floor(d); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago' }
  function attemptedFiles() {
    var f = {}
    ;(st.hist || []).forEach(function (a) { var ex = IDX.exams.filter(function (e) { return e.name === a.name })[0] || examById(a.exam_id); if (ex) f[ex.file] = 1 })
    return Object.keys(f)
  }
  function buildBank() {
    var b = { byId: {}, byPi: {} }
    IDX.exams.forEach(function (e) { (rowsOf(e.id) || []).forEach(function (r) { var o = b.byId[r[0]]; if (!o || (!o[4] && r[4])) b.byId[r[0]] = r }) })
    Object.keys(b.byId).forEach(function (k) { var r = b.byId[k]; if (r[5]) (b.byPi[r[5]] = b.byPi[r[5]] || []).push(r) })
    bank = b; return b
  }
  function ensureBank(all) {
    if (all) bankAll = true
    return Promise.all((bankAll ? files(IDX.exams) : attemptedFiles()).map(loadFile)).then(buildBank)
  }
  // Leitner boxes per question (device only): wrong -> box 0 (due now), right -> next box, longer gap
  function cardDue(q) { var c = (st.cards || {})[q]; return !c || c.due <= Date.now() }
  function setCard(q, ok) { st.cards = st.cards || {}; var c = st.cards[q] || { box: 0 }; c.box = ok ? Math.min(4, c.box + 1) : 0; c.due = Date.now() + BOX[c.box] * DAY; st.cards[q] = c }
  // One record per PI: every time the student saw it (real tests + drills), in order
  function piStats() {
    var m = {}, now = Date.now()
    var get = function (c) { return m[c] = m[c] || { code: c, txt: '', area: '', e: [] } }
    ;(st.hist || []).forEach(function (a) {
      ;(a.items || []).forEach(function (it) {
        if (!it[0]) return
        var p = get(it[0]); if (!p.txt && it[1]) p.txt = it[1]; if (!p.area && it[2]) p.area = it[2]
        p.e.push({ ts: a.ts, ok: !!it[3], q: it[3] ? null : it[4] })
      })
    })
    ;(st.drills || []).forEach(function (d) { if (m[d.pi]) m[d.pi].e.push({ ts: d.ts, ok: !!d.ok, q: d.ok ? null : d.q, drill: 1 }) })
    return Object.keys(m).map(function (c) {
      var p = m[c]; p.e.sort(function (a, b) { return a.ts - b.ts })
      p.seen = p.e.length; p.wrong = p.e.filter(function (x) { return !x.ok }).length
      p.streak = 0; for (var i = p.e.length - 1; i >= 0 && p.e[i].ok; i--) p.streak++
      p.last = p.e[p.e.length - 1].ts; p.days = (now - p.last) / DAY; p.acc = (p.seen - p.wrong) / p.seen
      p.status = !p.wrong ? 'Solid' : p.streak >= 3 ? 'Mastered' : p.streak ? 'Improving' : 'Weak'
      p.due = p.wrong > 0 && p.days >= GAP[Math.min(p.streak, 3)]
      p.score = !p.wrong ? 0 : (p.wrong + 1) / (p.seen + 2) * (p.streak >= 3 ? .3 : 1) * (1 + Math.min(p.days, 21) / 42)
      return p
    }).sort(function (a, b) { return b.score - a.score })
  }
  function missedSet(p) { var m = {}; p.e.forEach(function (x) { if (x.q) m[x.q] = 1 }); return m }
  // questions for a PI: previously missed first, then cards that are due, then the rest
  function poolFor(p, n) {
    var miss = missedSet(p)
    return (bank.byPi[p.code] || []).map(function (r) { return { r: r, k: (miss[r[0]] ? 0 : 2) + (cardDue(r[0]) ? 0 : 4) + Math.random() } })
      .sort(function (a, b) { return a.k - b.k }).slice(0, n).map(function (x) { return x.r })
  }
  function weakMix(P, n) {
    var pick = P.filter(function (p) { return p.wrong > 0 && p.status !== 'Mastered' && p.due }).slice(0, 8)
    if (!pick.length) pick = P.filter(function (p) { return p.wrong > 0 }).slice(0, 8)
    var per = Math.max(2, Math.ceil(n / Math.max(1, pick.length))) + 3, rows = [], seen = {}
    var lists = pick.map(function (p) { return poolFor(p, per) })
    for (var k = 0; k < per && rows.length < n; k++) lists.forEach(function (l) { if (rows.length < n && l[k] && !seen[l[k][0]]) { seen[l[k][0]] = 1; rows.push(l[k]) } })
    return shuffle(rows)
  }
  function startDrill(name, rows) {
    instructions({ id: 'drill:' + Date.now(), name: name, rows: rows, n: rows.length, mixed: true, drill: true, mins: Math.max(5, Math.ceil(rows.length * .7)) })
  }
  function drillCodes(codes, n, btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'Loading questions...' }
    ensureBank().then(function () {
      var P = piStats().filter(function (p) { return codes.indexOf(p.code) >= 0 }), rows = weakMix(P, n)
      if (rows.length < 3) { if (btn) { btn.disabled = false; btn.textContent = 'Try again' } alert('Not enough questions in the bank for these PIs yet.'); return }
      startDrill('PI Quiz: ' + (P.length === 1 ? P[0].code : P.length + ' PIs'), rows)
    }, function (er) { if (btn) btn.disabled = false; alert(er.message) })
  }
  function dots(p, n) { return p.e.slice(-n).map(function (x) { return '<i class="sc-d ' + (x.ok ? 'ok' : 'no') + '" title="' + new Date(x.ts).toLocaleDateString() + (x.drill ? ' (drill)' : '') + '"></i>' }).join('') }
  function sBadge(s) { return '<span class="sc-b ' + s.toLowerCase() + '">' + s + '</span>' }
  function piHead(p) { return '<b>' + esc(p.code) + '</b>' + (p.txt ? ' - ' + esc(p.txt) : '') }
  function studyQ(r, n) {
    return '<div class="sc-q"><div class="sc-qt">' + (n ? n + '. ' : '') + esc(r[1]) + '</div>' + r[2].map(function (o, j) { return '<div class="sc-o' + (j === r[3] ? ' ok' : '') + '">' + L[j] + '. ' + esc(o) + (j === r[3] ? ' <b>**</b>' : '') + '</div>' }).join('') + (r[4] ? '<div class="sc-ex"><b>Why:</b> ' + esc(r[4]) + '</div>' : '') + '</div>'
  }
  function firstSentence(t) { var m = String(t).match(/^.*?[.?!](\s|$)/); return (m ? m[0] : String(t).slice(0, 110)).trim() }
  function conceptsOf(pool, miss) {
    var out = [], seen = {}
    pool.forEach(function (r) { if (r[4] && !seen[r[4]]) { seen[r[4]] = 1; out.push(r) } })
    return out.sort(function (a, b) { return (miss[b[0]] ? 1 : 0) - (miss[a[0]] ? 1 : 0) })
  }

  function showStudy() {
    clearInterval(timerId); test = null; mark('study'); setBar('PI Study Center', 'study')
    topright.innerHTML = '<button id="home">Test list</button> <button id="acct2">My Account</button>'
    $('#home').onclick = showList; $('#acct2').onclick = showAccount
    var P = piStats().filter(function (p) { return p.wrong > 0 })
    if (!P.length) { h('<div class="box"><h3>PI Study Center</h3><div class="body">' + ((st.hist || []).length ? 'You have not missed any performance indicators yet. Nice work!' : 'Finish a test and the performance indicators (PIs) you miss will show up here, with a study plan, flashcards and quizzes.') + '</div></div>'); return }
    var cnt = { Weak: 0, Improving: 0, Mastered: 0 }, due = P.filter(function (p) { return p.due })
    P.forEach(function (p) { cnt[p.status]++ })
    var plan = due.slice(0, 5)
    var html = '<div class="sc-kpis"><div class="sc-k"><span>Due for review</span><b>' + due.length + '</b></div><div class="sc-k"><span>Weak</span><b class="r">' + cnt.Weak + '</b></div><div class="sc-k"><span>Improving</span><b class="a">' + cnt.Improving + '</b></div><div class="sc-k"><span>Mastered</span><b class="g">' + cnt.Mastered + '</b></div></div>' +
      '<div class="sc-act"><button class="sc-btn pri" data-n="10">Quiz my weakest PIs (10)</button><button class="sc-btn pri" data-n="20">Quiz (20)</button><button class="sc-btn" id="sc_dl">Download study sheet</button><span id="sc_st" class="sc-st"></span></div>' +
      '<div class="box"><h3>Today\'s plan</h3><div class="body">' + (plan.length ? plan.map(function (p) {
        return '<div class="sc-plan"><div class="sc-pt"><div>' + piHead(p) + '</div><small>' + esc(p.area || '') + ' &middot; missed ' + p.wrong + ' of ' + p.seen + ' &middot; last seen ' + agoD(p.days) + '</small></div><div class="sc-dots">' + dots(p, 8) + '</div>' + sBadge(p.status) +
          '<button class="sc-btn" data-s="' + esc(p.code) + '">Study</button><button class="sc-btn pri" data-d="' + esc(p.code) + '">Quiz</button></div>'
      }).join('') : 'Nothing is due right now. Weak PIs come back after 1 day, then 3, then 14 as you answer them correctly.') + '</div></div>' +
      '<div class="box"><h3>All PIs you have missed</h3><div class="body"><div class="sc-tool"><input id="sc_q" placeholder="Search PI or topic" value="' + esc(scf.q) + '"><div class="sc-chips" id="sc_f">' +
      [['due', 'Due'], ['all', 'All'], ['Weak', 'Weak'], ['Improving', 'Improving'], ['Mastered', 'Mastered']].map(function (c) { return '<a href="#" data-f="' + c[0] + '" class="' + (scf.f === c[0] ? 'on' : '') + '">' + c[1] + '</a>' }).join('') + '</div></div><div id="sc_tb"></div></div></div>'
    h(html)
    var say = function (t) { $('#sc_st').textContent = t || '' }
    var weak = function (n) { say('Loading questions...'); ensureBank().then(function () { var rows = weakMix(P, n); if (rows.length < 3) { say(''); return alert('Not enough questions in the bank for these PIs yet.') } startDrill('PI Quiz: weakest PIs', rows) }, function (er) { say(''); alert(er.message) }) }
    main.querySelectorAll('[data-n]').forEach(function (b) { b.onclick = function () { weak(+b.dataset.n) } })
    $('#sc_dl').onclick = function () { say('Building study sheet...'); ensureBank().then(function () { studySheet(P.filter(function (p) { return p.status !== 'Mastered' }).slice(0, 10)); say('') }, function (er) { say(''); alert(er.message) }) }
    main.querySelectorAll('[data-s]').forEach(function (b) { b.onclick = function () { showPI(b.dataset.s) } })
    main.querySelectorAll('[data-d]').forEach(function (b) { b.onclick = function () { drillCodes([b.dataset.d], 10, b) } })
    var table = function () {
      var q = scf.q.toLowerCase()
      var v = P.filter(function (p) { return (scf.f === 'all' || (scf.f === 'due' ? p.due : p.status === scf.f)) && (!q || (p.code + ' ' + p.txt + ' ' + p.area).toLowerCase().indexOf(q) >= 0) })
      $('#sc_tb').innerHTML = v.length ? '<table class="sc-t"><thead><tr><th>PI</th><th>Topic</th><th>Missed</th><th>Recent</th><th>Status</th><th>Last seen</th></tr></thead><tbody>' + v.map(function (p, i) {
        return '<tr data-i="' + i + '"><td><b>' + esc(p.code) + '</b></td><td>' + esc(p.txt) + '<small>' + esc(p.area) + '</small></td><td>' + p.wrong + ' / ' + p.seen + '</td><td class="sc-dots">' + dots(p, 6) + '</td><td>' + sBadge(p.status) + '</td><td>' + agoD(p.days) + '</td></tr>'
      }).join('') + '</tbody></table>' : '<p>Nothing matches.</p>'
      $('#sc_tb').querySelectorAll('tr[data-i]').forEach(function (tr) { tr.onclick = function () { showPI(v[+tr.dataset.i].code) } })
    }
    $('#sc_q').oninput = function () { scf.q = this.value; table() }
    main.querySelectorAll('#sc_f a').forEach(function (a) { a.onclick = function (ev) { ev.preventDefault(); scf.f = a.dataset.f; main.querySelectorAll('#sc_f a').forEach(function (x) { x.classList.toggle('on', x === a) }); table() } })
    table()
  }

  function showPI(code) {
    clearInterval(timerId); test = null; mark('pi', code); setBar('PI Study - ' + code, 'study')
    topright.innerHTML = '<button id="home">Study Center</button>'; $('#home').onclick = showStudy
    var P = piStats().filter(function (p) { return p.code === code })[0]
    if (!P) return showStudy()
    h('<div class="sc-load">Loading questions...</div>')
    ensureBank().then(function () { drawPI(P) }, function (er) { h('<div class="box"><div class="body">' + esc(er.message) + '</div></div>') })
  }
  function drawPI(P) {
    var pool = bank.byPi[P.code] || [], miss = missedSet(P), mrows = pool.filter(function (r) { return miss[r[0]] })
    var concepts = conceptsOf(pool, miss).slice(0, 10), dueN = pool.filter(function (r) { return cardDue(r[0]) }).length
    var next = P.status === 'Solid' ? '' : Math.max(0, Math.ceil(P.last / DAY + GAP[Math.min(P.streak, 3)] - Date.now() / DAY))
    h('<div class="box"><h3>' + piHead(P) + '</h3><div class="body"><p class="sc-sub">' + esc(P.area || '') + ' &middot; ' + sBadge(P.status) + '</p>' +
      '<div class="sc-kpis"><div class="sc-k"><span>Missed</span><b class="r">' + P.wrong + '</b></div><div class="sc-k"><span>Seen</span><b>' + P.seen + '</b></div><div class="sc-k"><span>Accuracy</span><b>' + Math.round(P.acc * 100) + '%</b></div><div class="sc-k"><span>Right in a row</span><b>' + P.streak + '</b></div></div>' +
      '<p>History: <span class="sc-dots">' + dots(P, 20) + '</span> <small>(oldest to newest; green = right, red = missed)</small></p>' +
      (next === '' ? '' : '<p>' + (P.status === 'Mastered' ? 'Mastered - quick refresher ' : 'Next review ') + (next <= 0 ? '<b>due now</b>' : 'in ' + next + ' day' + (next === 1 ? '' : 's')) + '. Answer it right 3 times in a row to master it.</p>') +
      '<div class="sc-act"><button class="sc-btn pri" id="pi_cards"' + (pool.length ? '' : ' disabled') + '>Flashcards (' + dueN + ' due)</button><button class="sc-btn pri" id="pi_drill"' + (pool.length >= 3 ? '' : ' disabled') + '>Quiz 10 questions</button><button class="sc-btn" id="pi_dl">Download study sheet</button><button class="sc-btn" id="pi_cs">Practice cases with this PI</button>' + (bankAll ? '' : '<button class="sc-btn" id="pi_all">Find more questions in all exams</button>') + '</div>' +
      '<p class="sc-sub">' + pool.length + ' unique question' + (pool.length === 1 ? '' : 's') + ' in the bank for this PI' + (pool.length < 6 && !bankAll ? ' (only the exams you have taken are searched)' : '') + '.</p></div></div>' +
      '<div class="box"><h3>Key concepts</h3><div class="body">' + (concepts.length ? concepts.map(function (r) { return '<details class="sc-det"' + (miss[r[0]] ? ' open' : '') + '><summary>' + esc(firstSentence(r[4])) + '</summary><div>' + esc(r[4]) + '</div><small>From: ' + esc(r[1]) + '</small></details>' }).join('') : 'No explanations are listed in the exam key for this PI. Use the flashcards and quizzes instead.') + '</div></div>' +
      '<div class="box"><h3>Questions you missed (' + mrows.length + ')</h3><div class="body">' + (mrows.length ? mrows.map(function (r, i) { return studyQ(r, i + 1) }).join('') : 'The exact questions you missed are not in the loaded question bank. Try "Find more questions in all exams".') + '</div></div>')
    $('#pi_cards').onclick = function () { runCards(P, poolFor(P, 12).sort(function (a, b) { return (cardDue(b[0]) ? 1 : 0) - (cardDue(a[0]) ? 1 : 0) })) }
    $('#pi_drill').onclick = function () { drillCodes([P.code], 10, this) }
    $('#pi_dl').onclick = function () { studySheet([P]) }
    $('#pi_cs').onclick = function () { CS.f = { q: '', cluster: '', category: '', event: '', area: '', pi: P.code, y1: '', y2: '', level: '', fresh: false, saved: false, sort: 'new' }; CS.page = 0; showCases('all') }
    if ($('#pi_all')) $('#pi_all').onclick = function () { this.disabled = true; this.textContent = 'Loading every exam...'; ensureBank(true).then(function () { drawPI(P) }, function (er) { alert(er.message); drawPI(P) }) }
  }
  function runCards(P, list) {
    var i = 0, got = 0
    var step = function () {
      if (i >= list.length) { h('<div class="box"><h3>Flashcards done</h3><div class="body"><p>You knew <b>' + got + '</b> of ' + list.length + '. Cards you missed come back right away; cards you knew come back in 1, 3, 7, then 21 days.</p><button class="sc-btn pri" id="fc_b">Back to ' + esc(P.code) + '</button></div></div>'); $('#fc_b').onclick = function () { showPI(P.code) }; return }
      var r = list[i]
      h('<div class="sc-card"><div class="sc-cc">Card ' + (i + 1) + ' of ' + list.length + ' &middot; ' + esc(P.code) + '</div><div class="sc-qt">' + esc(r[1]) + '</div>' +
        r[2].map(function (o, j) { return '<div class="sc-o" data-j="' + j + '">' + L[j] + '. ' + esc(o) + '</div>' }).join('') +
        '<div id="fc_a" class="sc-ex" hidden><b>Answer: ' + L[r[3]] + '.</b> ' + esc(r[2][r[3]]) + (r[4] ? '<div>' + esc(r[4]) + '</div>' : '') + '</div>' +
        '<div class="sc-act"><button class="sc-btn pri" id="fc_s">Show answer</button><span id="fc_g" hidden><button class="sc-btn" id="fc_n">Missed it</button> <button class="sc-btn pri" id="fc_y">Got it</button></span><button class="sc-btn" id="fc_x" style="margin-left:auto">Stop</button></div></div>')
      $('#fc_s').onclick = function () {
        $('#fc_a').hidden = false; $('#fc_g').hidden = false; this.hidden = true
        var o = main.querySelector('.sc-o[data-j="' + r[3] + '"]'); if (o) o.classList.add('ok')
      }
      var grade = function (ok) { setCard(r[0], ok); save(); if (ok) got++; i++; step() }
      $('#fc_y').onclick = function () { grade(true) }; $('#fc_n').onclick = function () { grade(false) }
      $('#fc_x').onclick = function () { showPI(P.code) }
    }
    if (!list.length) return alert('No questions found for this PI yet.')
    step()
  }
  function studySheet(Ps) {
    var out = '<html><head><meta charset="utf-8"><title>PI Study Sheet</title>' + RCSS + '<style>.k{margin:4px 0 4px 20px;font-size:14px}.sm{color:#555;font-size:13px}</style></head><body><h1>Ontario DECA Practice - PI Study Sheet</h1><p>' + esc(st.user.name) + ' - ' + esc(st.user.school) + '<br>' + new Date().toLocaleString() + '</p>'
    Ps.forEach(function (p) {
      var pool = bank.byPi[p.code] || [], miss = missedSet(p)
      out += '<h2>' + esc(p.code) + (p.txt ? ' - ' + esc(p.txt) : '') + '</h2><p class="sm">' + esc(p.area || '') + ' - missed ' + p.wrong + ' of ' + p.seen + ' - ' + p.status + '</p>'
      var c = conceptsOf(pool, miss).slice(0, 6)
      if (c.length) out += '<h3>Key concepts</h3>' + c.map(function (r) { return '<div class="k">&bull; ' + esc(r[4]) + '</div>' }).join('')
      var m = pool.filter(function (r) { return miss[r[0]] })
      if (m.length) out += '<h3>Questions you missed</h3>' + m.map(function (r) { return '<div class="q"><b>' + esc(r[1]) + '</b></div><div class="x green">Correct answer: ' + L[r[3]] + '. ' + esc(r[2][r[3]]) + '</div>' + (r[4] ? '<div class="x">' + esc(r[4]) + '</div>' : '') }).join('')
    })
    download('DECA-PI-study-sheet.html', out + '</body></html>')
  }

  // ---------- case practice ----------
  // Cases live in the cases / case_events tables (read-only for students). Each student's event is in
  // profiles.event (set by an admin) and their practice history in case_practice. Matching to weak spots is done here, using
  // the same exam history the PI Study Center uses (piStats) plus topic-area accuracy (agg).
  var CS = { facets: null, ev: undefined, prac: null, tab: 'rec', f: { q: '', cluster: '', category: '', event: '', area: '', pi: '', y1: '', y2: '', level: '', fresh: false, saved: false, sort: 'new' }, page: 0 }
  var CASE_LIST = 'id,event,year,level,title,company,summary,areas,pis,pi_codes,team'
  function restRange(path) {
    return token().then(function (t) {
      return fetch(CFG.url + '/rest/v1/' + path, { headers: { apikey: CFG.key, Authorization: 'Bearer ' + t, Prefer: 'count=exact' } }).then(function (r) {
        if (!r.ok) return r.text().then(function (m) { throw { msg: m } })
        var cr = r.headers.get('content-range') || '', tot = +(cr.split('/')[1] || 0)
        return r.json().then(function (rows) { return { rows: rows, total: tot } })
      })
    })
  }
  function upsert(table, body, conflict) {
    return token().then(function (t) {
      return fetch(CFG.url + '/rest/v1/' + table + '?on_conflict=' + conflict, { method: 'POST', headers: { apikey: CFG.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(body) }).then(function (r) { if (!r.ok) return r.text().then(function (m) { throw { msg: m } }) })
    })
  }
  function uid() { return (sess() || {}).uid }
  function csLoad(force) {
    var jobs = []
    if (!CS.facets || force) jobs.push(rpc('case_facets').then(function (f) { CS.facets = f }))
    CS.ev = (st.user && st.user.event) || null
    if (!CS.prac || force) jobs.push(rest('case_practice?select=case_id,saved,practiced_at,times,ratings,notes&user_id=eq.' + uid()).then(function (r) { CS.prac = {}; r.forEach(function (p) { CS.prac[p.case_id] = p }) }))
    jobs.push(rpc('my_partner').then(function (p) { CS.partner = p || { incoming: [], outgoing: [] } }, function () { CS.partner = { incoming: [], outgoing: [] } }))
    jobs.push(rest('case_assignments?select=case_id,note,due_on,assigned_at&user_id=eq.' + uid() + '&order=assigned_at.desc').then(function (r) { CS.asg = r }, function () { CS.asg = [] }))
    return Promise.all(jobs)
  }
  function evInfo(code) { return ((CS.facets && CS.facets.events) || []).filter(function (e) { return e.code === code })[0] }
  function areaAcc() { var a = agg().ar, o = {}; Object.keys(a).forEach(function (k) { if (a[k].t >= 3) o[k] = (a[k].t - a[k].w) / a[k].t }); return o }
  // How useful a case is for this student right now, and why
  function caseMatch(c, P, A) {
    var s = 0, why = [], weakPis = []
    ;(c.pi_codes || []).forEach(function (code) {
      var p = P[code]; if (!p || !p.wrong) return
      var w = (p.wrong + 1) / (p.seen + 2) * (p.status === 'Mastered' ? .3 : 1)
      s += 3 * w; weakPis.push(p)
    })
    if (weakPis.length) why.push('Weak PI' + (weakPis.length > 1 ? 's' : '') + ': ' + weakPis.map(function (p) { return p.code }).join(', '))
    ;(c.areas || []).forEach(function (a) { if (A[a] != null && A[a] < .75) { s += 2 * (1 - A[a]); why.push(a + ' (you score ' + Math.round(A[a] * 100) + '%)') } })
    if (c.year >= 2017) s += .3
    var pr = CS.prac[c.id]
    if (pr && pr.practiced_at) { var d = (Date.now() - Date.parse(pr.practiced_at)) / DAY; s *= d < 14 ? .25 : .6; why.push('Practiced ' + agoD(d)) }
    return { s: s, why: why, weak: weakPis }
  }
  function csShell(active) {
    clearInterval(timerId); test = null; setBar('Practice Cases', 'study')
    topright.innerHTML = '<button id="home">Test list</button> <button id="stc">PI Study</button>'
    $('#home').onclick = showList; $('#stc').onclick = showStudy
    return '<div class="cs-tabs"><a href="#" data-tab="rec" class="' + (active === 'rec' ? 'on' : '') + '">Recommended for you</a><a href="#" data-tab="all" class="' + (active === 'all' ? 'on' : '') + '">Browse all cases</a><a href="#" data-tab="mine" class="' + (active === 'mine' ? 'on' : '') + '">My practice</a><a href="#" data-tab="partner" class="' + (active === 'partner' ? 'on' : '') + '">Partner' + (CS.partner && CS.partner.incoming && CS.partner.incoming.length ? ' <span class="cs-dot">' + CS.partner.incoming.length + '</span>' : '') + '</a></div>'
  }
  function csWire() { main.querySelectorAll('[data-tab]').forEach(function (a) { a.onclick = function (ev) { ev.preventDefault(); CS.tab = a.dataset.tab; showCases() } }) }
  function csErr(e) { h('<div class="box"><h3>Practice Cases</h3><div class="body">Could not load cases: ' + esc(e && e.msg || 'network error') + '<p><button class="sc-btn" id="cs_retry">Try again</button></p></div></div>'); $('#cs_retry').onclick = function () { showCases() } }
  function showCases(tab) {
    if (typeof tab === 'string') CS.tab = tab
    mark('cases'); csShell(CS.tab); h('<div class="sc-load">Loading cases...</div>')
    csLoad().then(function () { if (CS.tab === 'all') csBrowse(); else if (CS.tab === 'mine') csMine(); else if (CS.tab === 'partner') csPartner(); else csRec() }, csErr)
  }
  function caseCard(c, m) {
    var pr = CS.prac[c.id]
    return '<div class="cs-card" data-case="' + esc(c.id) + '"><div class="cs-ct"><b>' + esc(c.company || c.title) + '</b><span>' + esc(c.title) + (c.team ? ' &middot; Team' : '') + '</span></div>' +
      '<p>' + esc(c.summary || '') + '</p><div class="cs-tags">' + (c.areas || []).map(function (a) { return '<span class="cs-tag">' + esc(a) + '</span>' }).join('') +
      (pr && pr.practiced_at ? '<span class="cs-tag ok">&#10003; Done' + (pr.times > 1 ? ' ' + pr.times + 'x' : '') + '</span>' : '') + (pr && pr.saved ? '<span class="cs-tag sv">Saved</span>' : '') + (CS.asg || []).filter(function (a) { return a.case_id === c.id }).map(asgTag).join('') + '</div>' +
      (m && m.why.length ? '<div class="cs-why">' + m.why.map(esc).join(' &middot; ') + '</div>' : '') + '</div>'
  }
  function wireCards() { main.querySelectorAll('[data-case]').forEach(function (d) { d.onclick = function () { showCase(d.dataset.case) } }) }
  function csRec() {
    var head = csShell('rec'), open = asgOpen()
    if (open.length && !CS.asgShown) {
      h(head + '<div class="sc-load">Loading your assigned cases...</div>'); csWire()
      return rest('cases?select=' + CASE_LIST + '&id=in.(' + open.map(function (a) { return encodeURIComponent('"' + a.case_id + '"') }).join(',') + ')').then(function (rows) { CS.asgRows = rows; CS.asgShown = true; csRec(); CS.asgShown = false }, csErr)
    }
    var asgHtml = open.length && CS.asgRows ? '<div class="box"><h3>Assigned by your advisor</h3><div class="body"><div class="cs-grid" style="margin:0">' + open.map(function (a) { var c = CS.asgRows.filter(function (r) { return r.id === a.case_id })[0]; return c ? caseCard(c, a.note ? { why: ['Note: ' + a.note], weak: [], s: 0 } : null) : '' }).join('') + '</div></div></div>' : ''
    if (!CS.ev || !evInfo(CS.ev) || !evInfo(CS.ev).n) {
      h(head + '<div class="box"><h3>Recommended cases</h3><div class="body">' + (CS.ev
        ? '<p>Your event is <b>' + esc(CS.ev) + '</b>, and there are no role-play or case-study cases for it in the library yet.</p><p>You can still practice with cases from any event in <b>Browse all cases</b>.</p>'
        : '<p>Your advisor has not set your DECA event yet, so cases can\'t be matched to you. Ask them to set it in the admin portal.</p><p>Meanwhile, you can browse every case in <b>Browse all cases</b>.</p>') +
        '<button class="sc-btn pri" id="cs_go_all">Browse all cases</button></div></div>' + asgHtml)
      csWire(); $('#cs_go_all').onclick = function () { showCases('all') }; return
    }
    var E = evInfo(CS.ev) || { name: CS.ev, n: 0 }
    h(head + '<div class="sc-load">Finding the best cases for ' + esc(E.name) + '...</div>'); csWire()
    rest('cases?select=' + CASE_LIST + '&event=eq.' + encodeURIComponent(CS.ev) + '&order=year.desc.nullslast').then(function (rows) {
      var P = {}; piStats().forEach(function (p) { P[p.code] = p }); var A = areaAcc(), hasData = (st.hist || []).length > 0
      var scored = rows.map(function (c) { return { c: c, m: caseMatch(c, P, A) } }).sort(function (a, b) { return b.m.s - a.m.s || (b.c.year || 0) - (a.c.year || 0) })
      var weakIn = {}; scored.forEach(function (x) { x.m.weak.forEach(function (p) { weakIn[p.code] = p }) })
      var top = scored.slice(0, 12)
      h(head + asgHtml + '<div class="box"><h3>' + esc(E.name) + '</h3><div class="body"><p class="sc-st">Your event: <b>' + esc(CS.ev) + '</b> &middot; ' + rows.length + ' cases in this event</p>' +
        (hasData ? (Object.keys(weakIn).length ? '<p>Ranked by how many of your weak PIs and weak topics each case tests. Cases you practiced recently drop down the list.</p>' : '<p>None of your missed PIs show up in this event\'s cases yet, so these are ranked by your weakest topics and how recent the case is.</p>')
          : '<p><b>Take a practice exam</b> and these will be matched to the PIs and topics you miss. For now, the newest cases are first.</p>') + '</div></div>' +
        (rows.length ? '<div class="cs-grid">' + top.map(function (x) { return caseCard(x.c, x.m) }).join('') + '</div>' + (rows.length > 12 ? '<p style="text-align:center"><button class="sc-btn" id="cs_more">See all ' + rows.length + ' ' + esc(CS.ev) + ' cases</button></p>' : '')
          : '<div class="box"><div class="body">There are no cases for this event in the library yet. Try a related event from the list above, or browse all cases.</div></div>'))
      csWire(); wireCards()
      if ($('#cs_more')) $('#cs_more').onclick = function () { CS.f = { q: '', cluster: '', category: '', event: CS.ev, area: '', pi: '', y1: '', y2: '', level: '', fresh: false, saved: false, sort: 'new' }; CS.page = 0; showCases('all') }
    }, csErr)
  }
  function csQuery() {
    var f = CS.f, q = ['select=' + CASE_LIST], F = CS.facets
    var evs = (F.events || []).filter(function (e) { return (!f.cluster || e.cluster === f.cluster) && (!f.category || e.category === f.category) && (!f.event || e.code === f.event) }).map(function (e) { return e.code })
    if (f.cluster || f.category || f.event) q.push('event=in.(' + (evs.length ? evs.map(encodeURIComponent).join(',') : 'NONE') + ')')
    if (f.area) q.push('areas=cs.' + encodeURIComponent('{"' + f.area.replace(/"/g, '') + '"}'))
    if (f.pi) q.push('pi_codes=cs.' + encodeURIComponent('{"' + f.pi.replace(/"/g, '').toUpperCase() + '"}'))
    if (f.q.trim()) q = q.concat(searchParams(f.q).p)
    if (+f.y1) q.push('year=gte.' + (+f.y1)); if (+f.y2) q.push('year=lte.' + (+f.y2))
    if (f.level === 'none') q.push('level=is.null'); else if (f.level) q.push('level=eq.' + encodeURIComponent(f.level))
    var done = Object.keys(CS.prac).filter(function (k) { return CS.prac[k].practiced_at }), sv = Object.keys(CS.prac).filter(function (k) { return CS.prac[k].saved })
    if (f.fresh && done.length) q.push('id=not.in.(' + done.map(function (x) { return encodeURIComponent('"' + x + '"') }).join(',') + ')')
    if (f.saved) q.push('id=in.(' + (sv.length ? sv.map(function (x) { return encodeURIComponent('"' + x + '"') }).join(',') : '"none"') + ')')
    q.push('order=' + (f.sort === 'old' ? 'year.asc.nullslast' : 'year.desc.nullslast') + ',id')
    q.push('limit=24&offset=' + CS.page * 24)
    return 'cases?' + q.join('&')
  }
  function csBrowse() {
    var head = csShell('all'), F = CS.facets, f = CS.f
    var uniq = function (k) { var o = {}; (F.events || []).forEach(function (e) { o[e[k]] = 1 }); return Object.keys(o).sort() }
    var opt = function (list, cur, all) { return '<option value="">' + all + '</option>' + list.map(function (x) { var v = typeof x === 'string' ? x : x[0], l = typeof x === 'string' ? x : x[1]; return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(l) + '</option>' }).join('') }
    var evs = (F.events || []).filter(function (e) { return e.n && (!f.cluster || e.cluster === f.cluster) && (!f.category || e.category === f.category) })
    var weak = piStats().filter(function (p) { return p.wrong > 0 && p.status !== 'Mastered' }).slice(0, 6)
    var y = F.years || [1990, new Date().getFullYear()]
    h(head + '<div class="box"><div class="body cs-filters">' +
      '<input id="cf_q" placeholder="Search: AAM, HRM-26, CR:004, hotel..." value="' + esc(f.q) + '">' +
      '<select id="cf_cluster">' + opt(uniq('cluster'), f.cluster, 'All clusters') + '</select>' +
      '<select id="cf_category">' + opt(uniq('category'), f.category, 'All categories') + '</select>' +
      '<select id="cf_event">' + opt(evs.map(function (e) { return [e.code, e.name + ' (' + e.n + ')'] }), f.event, 'All events') + '</select>' +
      '<select id="cf_area">' + opt((F.areas || []).map(function (a) { return [a.area, a.area + ' (' + a.n + ')'] }), f.area, 'All instructional areas') + '</select>' +
      '<input id="cf_pi" list="cf_pis" placeholder="PI code, e.g. CR:004" value="' + esc(f.pi) + '"><datalist id="cf_pis">' + (F.pis || []).map(function (p) { return '<option value="' + esc(p.code) + '">' + esc(p.t) + ' (' + p.n + ')</option>' }).join('') + '</datalist>' +
      '<select id="cf_level">' + opt([['District', 'District'], ['State', 'State'], ['Provincial', 'Provincial'], ['none', 'Older numbered cases']], f.level, 'Any level') + '</select>' +
      '<span class="cs-yr">Years <input id="cf_y1" type="number" min="' + y[0] + '" max="' + y[1] + '" placeholder="' + y[0] + '" value="' + esc(f.y1) + '"> to <input id="cf_y2" type="number" min="' + y[0] + '" max="' + y[1] + '" placeholder="' + y[1] + '" value="' + esc(f.y2) + '"></span>' +
      '<select id="cf_sort">' + opt([['new', 'Newest first'], ['old', 'Oldest first']], f.sort, 'Newest first').replace('<option value="">Newest first</option>', '') + '</select>' +
      '<label><input type="checkbox" id="cf_fresh"' + (f.fresh ? ' checked' : '') + '> Not practiced yet</label><label><input type="checkbox" id="cf_saved"' + (f.saved ? ' checked' : '') + '> Saved only</label>' +
      '<button class="sc-btn" id="cf_clear">Clear filters</button></div><div id="cf_chips">' + searchChips(f.q) + '</div>' +
      (weak.length ? '<div class="cs-weak">Cases with your weak PIs: ' + weak.map(function (p) { return '<a href="#" data-wpi="' + esc(p.code) + '" title="' + esc(p.txt) + '"' + (f.pi === p.code ? ' class="on"' : '') + '>' + esc(p.code) + '</a>' }).join('') + '</div>' : '') +
      '</div><div id="cs_res"><div class="sc-load">Loading...</div></div>')
    csWire()
    var set = function (k, v) { f[k] = v; CS.page = 0; if (k === 'cluster' || k === 'category') f.event = ''; csBrowse() }
    var tq; $('#cf_q').oninput = function () { var v = this.value; clearTimeout(tq); tq = setTimeout(function () { f.q = v; CS.page = 0; $('#cf_chips').innerHTML = searchChips(v); csResults() }, 350) }
    ;['cluster', 'category', 'event', 'area', 'level', 'sort'].forEach(function (k) { $('#cf_' + k).onchange = function () { set(k, this.value) } })
    $('#cf_pi').onchange = function () { set('pi', this.value.trim().toUpperCase()) }
    $('#cf_y1').onchange = function () { set('y1', this.value) }; $('#cf_y2').onchange = function () { set('y2', this.value) }
    $('#cf_fresh').onchange = function () { set('fresh', this.checked) }; $('#cf_saved').onchange = function () { set('saved', this.checked) }
    $('#cf_clear').onclick = function () { CS.f = { q: '', cluster: '', category: '', event: '', area: '', pi: '', y1: '', y2: '', level: '', fresh: false, saved: false, sort: 'new' }; CS.page = 0; csBrowse() }
    main.querySelectorAll('[data-wpi]').forEach(function (a) { a.onclick = function (ev) { ev.preventDefault(); set('pi', f.pi === a.dataset.wpi ? '' : a.dataset.wpi) } })
    csResults()
  }
  var csSeq = 0
  function csResults() {
    var my = ++csSeq, box = $('#cs_res'); if (!box) return
    restRange(csQuery()).then(function (r) {
      if (my !== csSeq || !$('#cs_res')) return
      var P = {}; piStats().forEach(function (p) { P[p.code] = p }); var A = areaAcc(), pages = Math.ceil(r.total / 24)
      $('#cs_res').innerHTML = '<p class="sc-st">' + r.total + ' case' + (r.total === 1 ? '' : 's') + (pages > 1 ? ' &middot; page ' + (CS.page + 1) + ' of ' + pages : '') + '</p>' +
        (r.rows.length ? '<div class="cs-grid">' + r.rows.map(function (c) { return caseCard(c, caseMatch(c, P, A)) }).join('') + '</div>' : '<div class="box"><div class="body">No cases match these filters.</div></div>') +
        (pages > 1 ? '<div class="cs-pg"><button class="sc-btn" id="pg_p"' + (CS.page ? '' : ' disabled') + '>&lt; Previous</button><button class="sc-btn" id="pg_n"' + (CS.page + 1 < pages ? '' : ' disabled') + '>Next &gt;</button></div>' : '')
      wireCards()
      if ($('#pg_p')) { $('#pg_p').onclick = function () { CS.page--; csResults(); window.scrollTo(0, 0) }; $('#pg_n').onclick = function () { CS.page++; csResults(); window.scrollTo(0, 0) } }
    }, function (e) { if (my === csSeq && $('#cs_res')) $('#cs_res').innerHTML = '<div class="box"><div class="body">Could not load cases: ' + esc(e.msg || 'network error') + '</div></div>' })
  }
  function csMine() {
    var head = csShell('mine'), ids = Object.keys(CS.prac); (CS.asg || []).forEach(function (a) { if (ids.indexOf(a.case_id) < 0) ids.push(a.case_id) })
    if (!ids.length) { h(head + '<div class="box"><div class="body">You have not saved or practiced any cases yet. Open a case and use <b>Save</b> or <b>Mark practiced</b>.</div></div>'); csWire(); return }
    h(head + '<div class="sc-load">Loading...</div>'); csWire()
    rest('cases?select=' + CASE_LIST + '&id=in.(' + ids.map(function (x) { return encodeURIComponent('"' + x + '"') }).join(',') + ')').then(function (rows) {
      var pr = function (c) { return CS.prac[c.id] || {} }, open = asgOpen().map(function (a) { return a.case_id })
      var asg = rows.filter(function (c) { return open.indexOf(c.id) >= 0 })
      var sv = rows.filter(function (c) { return pr(c).saved && !pr(c).practiced_at && open.indexOf(c.id) < 0 })
      var dn = rows.filter(function (c) { return pr(c).practiced_at }).sort(function (a, b) { return Date.parse(CS.prac[b.id].practiced_at) - Date.parse(CS.prac[a.id].practiced_at) })
      var scoreOf = function (c) { var r = CS.prac[c.id].ratings || {}; if (r.total != null && r.max) return Math.round(100 * r.total / r.max); var lv = r.levels || r, k = Object.keys(lv).filter(function (x) { return typeof lv[x] === 'number' }); return k.length ? Math.round(100 * k.reduce(function (a, x) { return a + lv[x] }, 0) / (3 * k.length)) : null }
      h(head + (asg.length ? '<h3 class="cs-h">Assigned to you (' + asg.length + ')</h3><div class="cs-grid">' + asg.map(function (c) { return caseCard(c) }).join('') + '</div>' : '') + '<h3 class="cs-h">Saved to practice (' + sv.length + ')</h3>' + (sv.length ? '<div class="cs-grid">' + sv.map(function (c) { return caseCard(c) }).join('') + '</div>' : '<p class="sc-st">Nothing saved.</p>') +
        '<h3 class="cs-h">Practiced (' + dn.length + ')</h3>' + (dn.length ? '<table class="sc-t"><thead><tr><th>Case</th><th>Event</th><th>Times</th><th>Self-score</th><th>Last practiced</th></tr></thead><tbody>' + dn.map(function (c) { var p = CS.prac[c.id], s = scoreOf(c); return '<tr data-case="' + esc(c.id) + '"><td><b>' + esc(c.company || c.title) + '</b><small>' + esc(c.title) + '</small></td><td>' + esc(c.event) + '</td><td>' + p.times + '</td><td>' + (s == null ? '-' : s + '%') + '</td><td>' + agoD((Date.now() - Date.parse(p.practiced_at)) / DAY) + '</td></tr>' }).join('') + '</tbody></table>' : '<p class="sc-st">Nothing practiced yet.</p>'))
      csWire(); wireCards()
    }, csErr)
  }
  // ----- search parsing: event codes (AAM), code-year (HRM-26), years (2019), PI codes (CR:004) -----
  function parseCaseSearch(q) {
    var codes = {}; ((CS.facets && CS.facets.events) || []).forEach(function (e) { codes[e.code] = e })
    var out = { events: [], year: null, pis: [], text: [] }
    String(q || '').split(/[\s,]+/).filter(Boolean).forEach(function (t) {
      var u = t.toUpperCase(), m
      if (codes[u]) return out.events.push(u)
      if ((m = /^([A-Z]{2,5})-?(\d{2}|\d{4})$/.exec(u)) && codes[m[1]]) { out.events.push(m[1]); var y = +m[2]; out.year = y < 100 ? (y > (new Date().getFullYear() % 100) + 1 ? 1900 : 2000) + y : y; return }
      if (/^(19[89]\d|20[0-4]\d)$/.test(t)) return (out.year = +t)
      if (/^[A-Z]{2,3}:\d{3}$/.test(u)) return out.pis.push(u)
      out.text.push(t)
    })
    out.text = out.text.join(' ')
    return out
  }
  function searchParams(q) {
    var s = parseCaseSearch(q), p = []
    if (s.events.length) p.push('event=in.(' + s.events.map(encodeURIComponent).join(',') + ')')
    if (s.year) p.push('year=eq.' + s.year)
    if (s.pis.length) p.push('pi_codes=cs.' + encodeURIComponent('{' + s.pis.map(function (x) { return '"' + x + '"' }).join(',') + '}'))
    if (s.text) p.push('fts=wfts(english).' + encodeURIComponent(s.text))
    return { p: p, s: s }
  }
  function searchChips(q) {
    var s = parseCaseSearch(q), c = []
    s.events.forEach(function (e) { var E = evInfo(e); c.push('Event: ' + e + (E ? ' (' + E.name + ')' : '')) })
    if (s.year) c.push('Year: ' + s.year); s.pis.forEach(function (x) { c.push('PI: ' + x) }); if (s.text) c.push('Words: ' + s.text)
    return c.length > 1 || s.events.length || s.year || s.pis.length ? '<div class="cs-chips">Searching ' + c.map(function (x) { return '<span>' + esc(x) + '</span>' }).join('') + '</div>' : ''
  }
  // ----- assignments (student side) -----
  function asgOpen() { return (CS.asg || []).filter(function (a) { var p = CS.prac && CS.prac[a.case_id]; return !(p && p.practiced_at && Date.parse(p.practiced_at) >= Date.parse(a.assigned_at)) }) }
  function asgTag(a) { return '<span class="cs-tag as">Assigned' + (a.due_on ? ' &middot; due ' + new Date(a.due_on + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '') + '</span>' }
  // ----- recommendations from admin data (admin_student_detail pis/areas) -----
  function adRecommend(ev, pis, areas, skip) {
    var P = {}; (pis || []).forEach(function (p) { if (+p.wrong) P[p.pi] = p })
    var A = {}; (areas || []).forEach(function (a) { if (+a.seen >= 3) A[a.area] = (a.seen - a.wrong) / a.seen })
    return rest('cases?select=' + CASE_LIST + '&event=eq.' + encodeURIComponent(ev) + '&order=year.desc.nullslast').then(function (rows) {
      return rows.filter(function (c) { return !skip[c.id] }).map(function (c) {
        var s = 0, why = []
        ;(c.pi_codes || []).forEach(function (k) { var p = P[k]; if (p) { s += 3 * (+p.wrong + 1) / (+p.seen + 2); why.push(k) } })
        var w = why.length ? ['Weak PI' + (why.length > 1 ? 's' : '') + ': ' + why.join(', ')] : []
        ;(c.areas || []).forEach(function (a) { if (A[a] != null && A[a] < .75) { s += 2 * (1 - A[a]); w.push(a + ' ' + Math.round(A[a] * 100) + '%') } })
        if (c.year >= 2017) s += .3
        return { c: c, s: s, why: w }
      }).sort(function (a, b) { return b.s - a.s || (b.c.year || 0) - (a.c.year || 0) })
    })
  }
  // Case picker for admins: search (event codes work), optional note + due date, assign to one or more students
  function adCasePicker(emails, ev, done) {
    var m = document.createElement('div'); m.className = 'ad-modal'
    m.innerHTML = '<div class="ad-dlg wide"><h3>Assign a case to ' + (emails.length === 1 ? esc(emails[0]) : emails.length + ' students') + '</h3>' +
      '<input id="cp_q" class="ad-search" style="width:100%" placeholder="Search: AAM, HRM-26, CR:004, hotel..." value="' + esc(ev || '') + '"><div id="cp_chips"></div>' +
      '<div class="ad-row" style="margin:10px 0"><label class="ad-f" style="flex:1;margin:0">Note (optional)<input id="cp_note" placeholder="e.g. Focus on PI 3"></label><label class="ad-f" style="margin:0">Due (optional)<input id="cp_due" type="date"></label></div>' +
      '<div class="ad-pick" id="cp_l" style="max-height:340px"><div class="ad-empty">Searching...</div></div><div class="ad-act"><button class="ad-btn" id="cp_x">Close</button></div></div>'
    shell().appendChild(m)
    var close = function () { m.remove() }, seq = 0
    m.onclick = function (e) { if (e.target === m) close() }; $('#cp_x').onclick = close
    var run = function () {
      var my = ++seq, q = $('#cp_q').value, sp = searchParams(q)
      $('#cp_chips').innerHTML = searchChips(q)
      rest('cases?select=' + CASE_LIST + (sp.p.length ? '&' + sp.p.join('&') : '') + '&order=year.desc.nullslast,id&limit=30').then(function (rows) {
        if (my !== seq) return
        $('#cp_l').innerHTML = rows.length ? rows.map(function (c, i) { var dn = doneBy[c.id] || 0; return '<label><span><b>' + esc(c.company || c.title) + '</b>' + (dn ? ' <span class="ad-badge green">&#10003; ' + (emails.length === 1 ? 'Done' : 'Done by ' + dn + ' of ' + emails.length) + '</span>' : '') + '<small>' + esc(c.title) + ' &middot; ' + esc((c.areas || []).join(', ')) + '</small><small>' + esc(c.summary || '') + '</small></span><button class="ad-btn pri" data-as="' + i + '">Assign</button></label>' }).join('') : '<div class="ad-empty">No cases match.</div>'
        $('#cp_l').querySelectorAll('[data-as]').forEach(function (b) { b.onclick = function (ev2) {
          ev2.preventDefault(); var c = rows[+b.dataset.as]; b.disabled = true
          rpc('admin_assign_case', { p_emails: emails, p_case_id: c.id, p_note: $('#cp_note').value || null, p_due: $('#cp_due').value || null }).then(function (n) { b.textContent = 'Assigned ✓'; toast((c.company || c.title) + ' assigned to ' + n + ' student' + (n === 1 ? '' : 's')); if (done) done() }, function (e) { b.disabled = false; toast(e.msg) })
        } })
      }, function (e) { if (my === seq) $('#cp_l').innerHTML = '<div class="ad-empty">' + esc(e.msg || 'error') + '</div>' })
    }
    var t; $('#cp_q').oninput = function () { clearTimeout(t); t = setTimeout(run, 300) }
    var doneBy = {}
    var go = function () { $('#cp_q').focus(); Promise.all(emails.slice(0, 40).map(function (e) { return rpc('admin_case_status', { p_email: e }).catch(function () { return { practiced: [] } }) })).then(function (L) { L.forEach(function (x) { (x.practiced || []).forEach(function (p) { doneBy[p.case_id] = (doneBy[p.case_id] || 0) + 1 }) }); run() }) }
    if (CS.facets) go(); else rpc('case_facets').then(function (f) { CS.facets = f; go() }, go)
  }
  // Practice-cases card inside the admin student drawer
  function adCaseCard(email, x, holder) {
    var ev = evOf(email)
    holder.innerHTML = '<div class="ad-card"><div class="ad-ct"><h2>Practice cases</h2><span>' + (ev ? 'event ' + esc(ev) : 'no event set') + '</span></div><div class="ad-load" style="padding:10px">Loading...</div></div>'
    Promise.all([rpc('admin_case_status', { p_email: email }), CS.facets ? null : rpc('case_facets').then(function (f) { CS.facets = f })]).then(function (r) {
      var stt = r[0], skip = {}, recent = Date.now() - 14 * DAY
      var doneEver = {}; stt.practiced.forEach(function (p) { doneEver[p.case_id] = 1 })
      stt.assigned.forEach(function (a) { skip[a.case_id] = 1 }); stt.practiced.forEach(function (p) { if (Date.parse(p.practiced_at) > recent) skip[p.case_id] = 1 })
      var E = ev && evInfo(ev)
      var recP = E && E.n ? adRecommend(ev, x.pis, x.areas, skip) : Promise.resolve(null)
      recP.then(function (rec) {
        var pct = function (o) { return o.total != null && o.max ? ' &middot; self-score ' + Math.round(100 * o.total / o.max) + '%' : '' }
        var recHtml = !ev ? '<p class="ad-note">Set this student\'s event to get recommendations.</p>' : !rec ? '<p class="ad-note">There are no cases for ' + esc(ev) + ' in the library.</p>' :
          rec.slice(0, 3).map(function (z, i) { return '<div class="ad-advm"><div><b>' + esc(z.c.company || z.c.title) + '</b>' + (doneEver[z.c.id] ? ' <span class="ad-badge green">&#10003; Done before</span>' : '') + '<small>' + esc(z.c.title) + ' &middot; ' + esc((z.c.areas || []).join(', ')) + '</small><small>' + (z.why.length ? esc(z.why.join(' · ')) : 'Newest case for this event') + '</small></div><button class="ad-btn pri" data-ra="' + i + '">Assign</button></div>' }).join('')
        holder.innerHTML = '<div class="ad-card"><div class="ad-ct"><h2>Practice cases</h2><span>' + (ev ? 'event ' + esc(ev) : 'no event set') + '</span></div>' +
          '<div class="ad-lbl" style="margin-top:4px">Recommended for this student</div><div class="ad-advl">' + recHtml + '</div>' +
          '<div class="ad-lbl" style="margin-top:14px">Assigned (' + stt.assigned.length + ')</div><div class="ad-advl">' + (stt.assigned.length ? stt.assigned.map(function (a, i) {
            return '<div class="ad-advm"><div><b>' + esc(a.company || a.title) + '</b><small>' + esc(a.title) + (a.due_on ? ' &middot; due ' + esc(a.due_on) : '') + (a.note ? ' &middot; ' + esc(a.note) : '') + '</small></div>' +
              (a.done ? '<span class="ad-badge green">Done' + pct(a) + '</span>' : '<span class="ad-badge ' + (a.due_on && Date.parse(a.due_on + 'T23:59') < Date.now() ? 'red">Overdue' : 'gray">Not yet') + '</span>') + '<button class="ad-x" title="Unassign" data-un="' + i + '">&times;</button></div>'
          }).join('') : '<span class="mut">Nothing assigned.</span>') + '</div>' +
          '<div class="ad-row" style="margin-top:10px"><button class="ad-btn" id="dp_asg">Assign another case</button><button class="ad-btn" id="dp_pt">Set partner</button></div>' +
          '<p class="ad-note" id="dp_ptl" style="margin:8px 0 0"></p>' +
          (stt.practiced.length ? '<div class="ad-lbl" style="margin-top:14px">Practiced (' + stt.practiced.length + ')</div>' + table(['Case', 'Times', 'Self-score', 'When'], stt.practiced.slice(0, 8).map(function (p) { return [esc(p.company || p.title) + '<br><small class="mut">' + esc(p.title) + '</small>', p.times, p.total != null && p.max ? Math.round(100 * p.total / p.max) + '%' : '-', ago(p.practiced_at)] })) : '') + '</div>'
        var again = function () { adCaseCard(email, x, holder) }
        holder.querySelectorAll('[data-ra]').forEach(function (b) { b.onclick = function () { var c = rec[+b.dataset.ra].c; b.disabled = true; rpc('admin_assign_case', { p_emails: [email], p_case_id: c.id }).then(function () { toast('Case assigned'); again() }, function (e) { b.disabled = false; toast(e.msg) }) } })
        holder.querySelectorAll('[data-un]').forEach(function (b) { b.onclick = function () { var a = stt.assigned[+b.dataset.un]; rpc('admin_unassign_case', { p_email: email, p_case_id: a.case_id }).then(function () { toast('Unassigned'); again() }, function (e) { toast(e.msg) }) } })
        holder.querySelector('#dp_asg').onclick = function () { adCasePicker([email], ev, again) }
        var nameOf = function (e) { var r2 = adm.rows.filter(function (x) { return x.email === e })[0]; return r2 ? r2.name : e }
        rpc('admin_partners').then(function (L) {
          var mineP = (L || []).filter(function (p) { return p.a === email || p.b === email }), act = mineP.filter(function (p) { return p.status === 'active' })[0], el = holder.querySelector('#dp_ptl')
          if (el) el.innerHTML = act ? 'Partner: <b>' + esc(nameOf(act.a === email ? act.b : act.a)) + '</b> &middot; ' + act.judgings + ' judged role-play' + (act.judgings === 1 ? '' : 's') : mineP.length ? 'Partner request pending' : 'No practice partner'
          holder.querySelector('#dp_pt').onclick = function () {
            adModal({ title: 'Practice partner', text: 'Email of the student to pair with (leave blank to remove their partner). This replaces any current partner for both students.', input: act ? (act.a === email ? act.b : act.a) : '', ok: 'Save' }).then(function (v) {
              if (v == null) return; rpc('admin_set_partner', { p_email: email, p_partner_email: v.trim() || null }).then(function () { toast(v.trim() ? 'Partners set' : 'Partner removed'); again() }, function (e) { toast(e.msg) })
            })
          }
        }, function () {})
      })
    }).catch(function (e) { holder.innerHTML = '<div class="ad-card">Could not load cases: ' + esc(e && e.msg || 'error') + '</div>' })
  }

  // ----- live practice rounds (1 on 1 with your partner, or team vs team with another partner pair) -----
  // The database keeps the phase and deadlines; every screen polls round_state, so both sides always see the same clock.
  var RD = { st: null, key: '', off: 0, cases: {}, pts: {}, com: {}, notes: null, notesT: null, poll: 0, pick: '' }
  var PHASE = { lobby: 'Choose cases', prep: 'Prep time', vote: 'Who presents first?', read1: 'Judge reads the case', present1: 'Presentation 1', read2: 'Judge reads the case', present2: 'Presentation 2', grade: 'Final scoring', done: 'Round complete', cancelled: 'Round ended' }
  function rdCase(id) { if (!id) return Promise.resolve(null); if (RD.cases[id]) return Promise.resolve(RD.cases[id]); return rest('cases?select=*&id=eq.' + encodeURIComponent(id)).then(function (r) { return (RD.cases[id] = r[0] || null) }) }
  function rdNames(st, side) { return st.members.filter(function (m) { return m.side === side }).map(function (m) { return m.id === st.me ? 'You' : m.name.split(' ')[0] }).join(' & ') || 'Waiting for a pair to join' }
  function rdKey(st) { return [st.phase, st.ends, st.first, st.case1, st.case2, st.graded1, st.graded2, st.my_vote, st.members.map(function (m) { return m.id + m.side + m.ready + m.voted }).join()].join('|') }
  function rdLeft() { var st = RD.st; return st && st.ends ? Date.parse(st.ends) - (Date.now() + RD.off) : null }
  function rdTimer() { var ms = rdLeft(), el = $('#rd_clock'); if (el) el.textContent = ms == null ? '' : fmt(Math.max(0, ms)); return ms }
  function rdSet(st) { RD.st = st; RD.off = Date.parse(st.now) - Date.now() }
  // Judge feedback: 2 things done well and 2 to improve (required), plus optional general feedback
  function fbForm(px, v, who) {
    v = v || {}; var w = v.well || [], i = v.improve || []
    var f = function (id, val, ph) { return '<input class="fb-in" id="' + px + id + '" value="' + esc(val || '') + '" placeholder="' + ph + '" maxlength="300">' }
    return '<div class="fb"><div class="fb-col good"><b>2 things ' + esc(who) + ' did well <i>required</i></b>' + f('w1', w[0], '1. e.g. Strong opening that hooked the judge') + f('w2', w[1], '2. e.g. Covered every PI clearly') + '</div>' +
      '<div class="fb-col fix"><b>2 things ' + esc(who) + ' could improve <i>required</i></b>' + f('i1', i[0], '1. e.g. Give a specific example for PI 3') + f('i2', i[1], '2. e.g. Slow down at the close') + '</div>' +
      '<div class="fb-gen"><b>General feedback <i>optional</i></b><textarea id="' + px + 'g" rows="2" maxlength="1000" placeholder="Anything else they should know">' + esc(v.general || '') + '</textarea></div></div>'
  }
  function fbRead(px) { var g = function (id) { var e = $('#' + px + id); return e ? e.value.trim() : '' }; return { well: [g('w1'), g('w2')], improve: [g('i1'), g('i2')], general: g('g') } }
  function fbWire(px, onChange) { ['w1', 'w2', 'i1', 'i2', 'g'].forEach(function (id) { var e = $('#' + px + id); if (e) e.oninput = function () { onChange(fbRead(px)) } }) }
  // A score sheet can only be sent when every row has a score and the feedback is filled in
  function sheetCheck(c, E, pts, fb) {
    var rows = caseRows(c, E), left = rows.filter(function (r) { return pts[r.key] == null }).length
    if (left) return 'Score every row first (' + left + ' left).'
    fb = fb || {}
    if ((fb.well || []).filter(function (x) { return (x || '').trim().length >= 3 }).length < 2) return 'Write 2 things they did well.'
    if ((fb.improve || []).filter(function (x) { return (x || '').trim().length >= 3 }).length < 2) return 'Write 2 things they could improve.'
    return ''
  }
  function doneTag(id) { var p = CS.prac && CS.prac[id]; return p && p.practiced_at ? '<span class="cs-tag ok">&#10003; Done ' + agoD((Date.now() - Date.parse(p.practiced_at)) / DAY) + '</span>' : '' }
  function rdSkip() { var b = this; b.disabled = true; rpc('round_skip', { p_id: RD.st.id }).then(function (s2) { rdSet(s2); RD.key = ''; rdRender() }, function (e) { b.disabled = false; alert(e.msg || 'Could not skip.') }) }
  function startRound(team) { rpc('round_start', { p_team: !!team }).then(function (st) { rdSet(st); showRound() }, function (e) { alert(e.msg || 'Could not start the round.') }) }
  function joinTeamRound(id) { rpc('round_join_team', { p_id: id }).then(function (st) { rdSet(st); showRound() }, function (e) { alert(e.msg || 'Could not join.') }) }
  function showRound() {
    mark('round'); clearInterval(timerId); test = null
    setBar('Practice Round', 'study'); topright.innerHTML = '<button id="home">Test list</button>'; $('#home').onclick = function () { showList() }
    var boot = RD.st ? Promise.resolve(RD.st) : rpc('round_current')
    if (!CS.prac) csLoad().catch(function () {})
    h('<div class="sc-load">Loading round...</div>')
    Promise.all([boot, CS.facets ? null : rpc('case_facets').then(function (f) { CS.facets = f })]).then(function (r) {
      var st = r[0]; if (!st) { RD.st = null; return showCases('partner') }
      rdSet(st); RD.key = ''; RD.pts = {}; RD.com = {}; RD.notes = null
      rdRender()
      var n = 0
      timerId = setInterval(function () {
        var ms = rdTimer()
        if (++n % 2 === 0 || (ms != null && ms <= 0 && n % 1 === 0)) rpc('round_state', { p_id: RD.st.id }).then(function (s2) { rdSet(s2); if (rdKey(s2) !== RD.key) rdRender() }, function () {})
      }, 1000)
    }, function (e) { h('<div class="box"><div class="body">Could not load the round: ' + esc(e.msg || '') + '</div></div>') })
  }
  function rdRender() {
    var st = RD.st; RD.key = rdKey(st)
    var me = st.my_side, other = 3 - me, first = st.first, second = first ? 3 - first : null, ph = st.phase
    var myCaseId = st['case' + me], theirCaseId = st['case' + other]
    var target = other, targetGraded = st['graded' + target]
    var canGrade = first && !targetGraded && ((target === first && ['present1', 'read2', 'present2', 'grade'].indexOf(ph) >= 0) || (target === second && ['present2', 'grade'].indexOf(ph) >= 0))
    var canSubmit = canGrade && ((target === first && ['read2', 'present2', 'grade'].indexOf(ph) >= 0) || (target === second && ph === 'grade'))
    var presenting = (ph === 'present1' && me === first) || (ph === 'present2' && me === second)
    var reading = (ph === 'read1' && me === second) || (ph === 'read2' && me === first)
    var judgingNow = (ph === 'present1' && me === second) || (ph === 'present2' && me === first)
    var steps = ['lobby', 'prep', 'vote', 'read1', 'present1', 'read2', 'present2', 'grade', 'done']
    var head = '<style>' + CASE_CSS + '</style><div class="rd-head"><div><div class="rd-kind">' + (st.team ? 'Team case' : '1 on 1 case') + ' &middot; Side 1: ' + esc(rdNames(st, 1)) + ' &middot; Side 2: ' + esc(rdNames(st, 2)) + '</div><h2>' + PHASE[ph] + '</h2></div><div class="rd-clockwrap">' + (st.testing && st.ends ? '<button class="sc-btn rd-skip" id="rd_skip" title="Testing mode only">Skip timer &#9193;</button>' : '') + '<div class="rd-clock" id="rd_clock"></div></div></div>' + (st.testing ? '<div class="rd-testing">ADMIN: you can skip timers in this round.</div>' : '') +
      '<div class="rd-steps">' + steps.map(function (s, i) { var cur = steps.indexOf(ph); return '<i class="' + (i < cur ? 'done' : i === cur ? 'on' : '') + '" title="' + PHASE[s] + '"></i>' }).join('') + '</div>'
    var foot = ph === 'done' || ph === 'cancelled' ? '' : '<p class="rd-foot"><a href="#" id="rd_leave">Leave this round</a></p>'
    var notesRO = function (title) { return '<div class="box"><h3>' + (title || 'Your notes') + '</h3><div class="body"><div class="rd-notes-ro">' + (st.notes ? esc(st.notes) : '<span class="mut">You didn\'t type notes. Use your paper notes.</span>') + '</div><p class="sc-sub">Notes are locked while presenting.</p></div></div>' }
    var gradeBox = function (c) {
      return '<div class="box cs-after"><h3>Score ' + esc(rdNames(st, target)) + '</h3><div class="body"><p class="sc-sub">Click a number in each row of the evaluation form and fill in the feedback, then submit.</p>' +
        fbForm('rdf_', RD.com[target], rdNames(st, target)) + '<div class="sc-act"><button class="sc-btn pri" id="rd_submit"' + (canSubmit ? '' : ' disabled') + '>Submit score</button><span id="rd_msg" class="sc-st">' + (canSubmit ? '' : 'You can submit once the presentation time is over. Keep scoring as you watch.') + '</span></div></div></div>'
    }
    var draw = function (c, E, html) { h(head + html + foot); wire(c, E) }
    var wire = function (c, E) {
      rdTimer()
      if ($('#rd_skip')) $('#rd_skip').onclick = rdSkip
      if ($('#rd_leave')) $('#rd_leave').onclick = function (ev) { ev.preventDefault(); if (!confirm('Leave and end this round for everyone in it?')) return; rpc('round_leave', { p_id: st.id }).then(function () { RD.st = null; clearInterval(timerId); showCases('partner') }) }
      if ($('#rdf_w1')) fbWire('rdf_', function (v) { RD.com[target] = v })
      main.querySelectorAll('.cd-pt[data-row]').forEach(function (b) { b.onclick = function () { var p = RD.pts[target] = RD.pts[target] || {}, k = b.dataset.row, v = +b.dataset.v; if (p[k] === v) delete p[k]; else p[k] = v; var y = window.scrollY; RD.key = ''; rdRender(); window.scrollTo(0, y) } })
      if ($('#rd_submit')) $('#rd_submit').onclick = function () {
        var p = RD.pts[target] || {}, rows = caseRows(c, E), tot = 0, max = 0, n = 0, b = this
        rows.forEach(function (r) { max += r.scale[3][1]; if (p[r.key] != null) { tot += p[r.key]; n++ } })
        RD.com[target] = fbRead('rdf_'); var bad = sheetCheck(c, E, p, RD.com[target]); if (bad) { $('#rd_msg').textContent = bad; return }
        b.disabled = true
        rpc('round_grade', { p_id: st.id, p_pts: p, p_total: n ? tot : null, p_max: max, p_feedback: RD.com[target] }).then(function (s2) { rdSet(s2); RD.key = ''; rdRender(); toast('Score sent') }, function (e) { b.disabled = false; $('#rd_msg').textContent = e.msg || 'Could not submit.' })
      }
    }
    if (ph === 'cancelled') { h(head + '<div class="box"><div class="body"><p>This round was ended.</p><button class="sc-btn pri" id="rd_back">Back to Partner</button></div></div>'); $('#rd_back').onclick = function () { RD.st = null; clearInterval(timerId); showCases('partner') }; return }
    if (ph === 'lobby') return rdLobby(st, head, foot)
    if (ph === 'prep') {
      return rdCase(myCaseId).then(function (c) {
        var E = evInfo(c.event) || { name: c.event }
        if (RD.notes == null) RD.notes = st.notes || ''
        draw(c, E, '<div class="rd-tip">Read your case and plan your presentation. Type notes here or use paper. When the timer ends the case disappears' + (st.team ? '' : ' and your notes lock') + '.</div>' +
          '<div class="rd-split"><div class="cs-docwrap">' + caseDoc(c, E, { judge: false, form: false }) + '</div><div class="rd-side"><div class="box"><h3>Your notes</h3><div class="body"><textarea id="rd_notes" rows="18" placeholder="Key points, PIs to hit, questions to ask...">' + esc(RD.notes) + '</textarea><p class="sc-sub" id="rd_saved">Saved automatically. Only you can see these.</p></div></div></div></div>')
        $('#rd_notes').oninput = function () { RD.notes = this.value; clearTimeout(RD.notesT); $('#rd_saved').textContent = 'Saving...'; RD.notesT = setTimeout(function () { rpc('round_notes', { p_id: st.id, p_body: RD.notes }).then(function () { var s = $('#rd_saved'); if (s) s.textContent = 'Saved. Only you can see these.' }, function (e) { var s = $('#rd_saved'); if (s) s.textContent = e.msg || 'Could not save.' }) }, 700) }
      })
    }
    if (RD.notesT) { clearTimeout(RD.notesT); RD.notesT = null; if (RD.notes != null && RD.notes !== st.notes) rpc('round_notes', { p_id: st.id, p_body: RD.notes }).catch(function () {}) }
    if (ph === 'vote') {
      var lbl = function (sd) { return sd === me ? (st.team ? 'Our side' : 'Me') : (st.team ? 'Their side' : rdNames(st, sd)) }
      var waiting = st.members.filter(function (m) { return !m.voted }).map(function (m) { return m.id === st.me ? 'you' : m.name.split(' ')[0] })
      h(head + '<div class="box"><div class="body rd-center"><p>Prep is over and the cases are hidden. Vote on who presents first. If the vote is split, it\'s a coin flip.</p>' +
        '<div class="rd-votes">' + [me, other].map(function (sd) { return '<button class="sc-btn' + (st.my_vote === sd ? ' pri' : '') + '" data-vote="' + sd + '">' + esc(lbl(sd)) + ' first</button>' }).join('') + '</div>' +
        '<p class="sc-st">' + (waiting.length ? 'Waiting for: ' + esc(waiting.join(', ')) : 'Deciding...') + '</p></div></div>' + foot)
      wire()
      main.querySelectorAll('[data-vote]').forEach(function (b) { b.onclick = function () { rpc('round_vote', { p_id: st.id, p_side: +b.dataset.vote }).then(function (s2) { rdSet(s2); RD.key = ''; rdRender() }) } })
      return
    }
    if (ph === 'done') {
      var ids = [st.case1, st.case2]
      return Promise.all(ids.map(rdCase)).then(function (C) {
        var res = st.results || [], bySide = function (sd) { var mem = st.members.filter(function (m) { return m.side === sd }).map(function (m) { return m.id }); return res.filter(function (x) { return mem.indexOf(x.presenter) >= 0 })[0] }
        h(head + '<div class="box"><h3>Results</h3><div class="body">' + [1, 2].map(function (sd) {
          var x = bySide(sd), c = C[sd - 1]
          return '<div class="rd-res"><div><b>' + esc(rdNames(st, sd)) + '</b><small>' + esc(c ? (c.company || c.title) + ' (' + c.title + ')' : '') + '</small></div><div class="rd-score">' + (x && x.total != null ? x.total + '<small>/ ' + x.max + '</small>' : '-') + '</div>' + (x && x.comments ? '<div class="cs-jc">' + esc(x.comments) + '</div>' : '') + '</div>'
        }).join('') + '<p class="sc-sub">Scores are saved to each presenter\'s case history (open the case and look under "Scores from your partner").</p><p class="sc-sub">This case is finished, so your partnership has ended. Pick a partner again for your next case.</p><div class="sc-act"><button class="sc-btn pri" id="rd_end">End case</button>' + (myCaseId ? '<button class="sc-btn" id="rd_mycase">Open my case</button>' : '') + '</div></div></div>')
        $('#rd_end').onclick = function () { clearInterval(timerId); RD.st = null; CS.prac = null; csLoad(true).then(function () { showCases('rec') }, function () { showCases('rec') }) }
        if ($('#rd_mycase')) $('#rd_mycase').onclick = function () { clearInterval(timerId); RD.st = null; showCase(myCaseId) }
      })
    }
    // read / present / grade
    if (presenting) return h(head + '<div class="rd-tip big">You\'re presenting to ' + esc(rdNames(st, other)) + '. Go!</div>' + notesRO() + foot), wire()
    // Reading time and the presentation itself: first page (PIs) + judge pages only, no score sheet yet
    if (reading || judgingNow) {
      return rdCase(theirCaseId).then(function (c) {
        var E = evInfo(c.event) || { name: c.event }
        var tip = reading ? 'Read the judge pages for ' + esc(rdNames(st, other)) + '\'s case. When this timer ends they start presenting to you.' : 'You are the judge. Listen, and ask the highlighted questions. The score sheet opens when the presentation time is over.'
        var Q = judgingNow ? caseQuestions(c) : []
        draw(c, E, '<div class="rd-tip">' + tip + '</div>' + (Q.length ? '<div class="rd-qs"><b>Ask ' + esc(rdNames(st, other)) + ' these questions:</b><ol>' + Q.map(function (q) { return '<li>' + esc(q) + '</li>' }).join('') + '</ol></div>' : '') +
          '<div class="cs-docwrap">' + caseDoc(c, E, { other: true, hlQ: judgingNow, judge: true, noSituation: true, form: false }) + '</div>')
      })
    }
    // Judging period: score sheet first, with the first page and judge pages below for reference
    if (canSubmit) {
      return rdCase(theirCaseId).then(function (c) {
        var E = evInfo(c.event) || { name: c.event }
        draw(c, E, '<div class="rd-tip">Time to score ' + esc(rdNames(st, target)) + '. Click a number in each row, write feedback, then submit.' + (ph === 'read2' ? ' (The other side is reading the judge pages for the next case.)' : '') + '</div>' +
          '<div class="cs-docwrap">' + caseDoc(c, E, { other: true, formOnly: true, form: true, live: true, pts: RD.pts[target] || {}, who: rdNames(st, target) }) + '</div>' + gradeBox(c) +
          '<details class="rd-ref"><summary>Show the case\'s first page and judge pages</summary><div class="cs-docwrap">' + caseDoc(c, E, { other: true, judge: true, noSituation: true, form: false }) + '</div></details>')
      })
    }
    var waitMsg = ph === 'grade' ? 'Waiting for ' + esc(rdNames(st, other)) + ' to finish scoring you.' : ph === 'read1' || ph === 'read2' ? 'The judge is reading your case. You present next.' : 'Waiting...'
    h(head + '<div class="box"><div class="body rd-center"><p>' + waitMsg + '</p></div></div>' + ((ph === 'read1' || ph === 'read2') ? notesRO('Your notes (you\'ll present with these)') : '') + foot); wire()
  }
  function rdLobby(st, head, foot) {
    var me = st.my_side, other = 3 - me, mine = st['case' + me], theirs = st['case' + other]
    var full = [1, 2].every(function (sd) { return st.members.filter(function (m) { return m.side === sd }).length >= st.need })
    var meM = st.members.filter(function (m) { return m.id === st.me })[0] || {}
    Promise.all([rdCase(mine), rdCase(theirs)]).then(function (C) {
      var cm = C[0], ct = C[1]
      var teamCase = function (c) { return c && /TDM$/.test(c.event) }
      var warn = !st.team && (teamCase(cm) || teamCase(ct)) ? '<div class="rd-warn"><b>Heads up:</b> ' + (teamCase(cm) && teamCase(ct) ? 'both cases are team events' : 'one case is a team event') + ', so prep is 30 minutes' + (teamCase(cm) !== teamCase(ct) ? ' and the person with the individual case would sit around for about 20 extra minutes' : '') + '. For team events it\'s better to team up with another partner pair. <button class="sc-btn" id="rd_toteam">Switch to a team case</button></div>' : ''
      var sideBox = function (sd) {
        var c = sd === me ? cm : ct, mem = st.members.filter(function (m) { return m.side === sd })
        return '<div class="rd-sidebox' + (sd === me ? ' mine' : '') + '"><div class="rd-sh">' + (sd === me ? (st.team ? 'Your side' : 'You') : (st.team ? 'Other side' : esc(rdNames(st, sd)))) + '</div>' +
          (mem.length ? mem.map(function (m) { return '<div class="rd-mem">' + (m.ready ? '&#9989;' : '&#9711;') + ' ' + esc(m.id === st.me ? 'You' : m.name) + '</div>' }).join('') : '<div class="rd-mem mut">Waiting for another partner pair to join...</div>') +
          '<div class="rd-pick">' + (c ? '<b>' + esc(c.company || c.title) + '</b><small>' + esc(c.title) + (sd === me ? '' : '') + '</small>' : '<span class="mut">No case picked yet</span>') + '</div></div>'
      }
      h(head + warn + (st.team && !full ? '<div class="rd-tip">Waiting for another partner pair. They can join from their <b>Partner</b> tab under "Team rounds looking for opponents".</div>' : '') +
        '<div class="rd-sides">' + sideBox(me) + sideBox(other) + '</div>' +
        '<div class="box"><h3>' + (st.team ? 'Pick your side\'s case' : 'Pick your case') + '</h3><div class="body"><input id="rd_q" class="cs-in" style="width:100%" placeholder="Search: ' + (st.team ? 'ETDM, MTDM, BLTDM...' : 'your event code, e.g. HRM') + ', or a company or topic" value="' + esc(RD.pick || (st.team ? (CS.ev && /TDM$/.test(CS.ev) ? CS.ev : '') : (CS.ev || ''))) + '"><div id="rd_chips"></div><div id="rd_list" class="cs-plist"></div>' +
        (st.team ? '<p class="sc-sub">Team rounds use team decision making cases: 30 minutes to prep together, 15 minutes to present.</p>' : '<p class="sc-sub">Individual cases: 10 minutes prep, 10 minutes to present.</p>') + '</div></div>' +
        '<div class="rd-ready"><label><input type="checkbox" id="rd_ready"' + (meM.ready ? ' checked' : '') + (mine ? '' : ' disabled') + '> I\'m ready to start</label><span class="sc-st">' + (mine ? 'Prep starts for everyone when all ' + (st.need * 2) + ' people are ready.' : 'Pick a case first.') + '</span></div>' + foot)
      rdTimer()
      if ($('#rd_toteam')) $('#rd_toteam').onclick = function () { if (!confirm('End this 1 on 1 case and start a team case instead? You and your partner will wait for another pair to join.')) return; rpc('round_leave', { p_id: st.id }).then(function () { clearInterval(timerId); RD.st = null; startRound(true) }) }
      $('#rd_leave') && ($('#rd_leave').onclick = function (ev) { ev.preventDefault(); if (!confirm('Leave and end this round for everyone in it?')) return; rpc('round_leave', { p_id: st.id }).then(function () { RD.st = null; clearInterval(timerId); showCases('partner') }) })
      $('#rd_ready').onchange = function () { rpc('round_set', { p_id: st.id, p_case: null, p_ready: this.checked }).then(function (s2) { rdSet(s2); RD.key = ''; rdRender() }, function (e) { alert(e.msg) }) }
      var seq = 0, run = function () {
        var my = ++seq, q = $('#rd_q').value; RD.pick = q; $('#rd_chips').innerHTML = searchChips(q)
        var sp = searchParams(q), extra = st.team ? ['event=like.*TDM'] : []
        rest('cases?select=' + CASE_LIST + (sp.p.concat(extra).length ? '&' + sp.p.concat(extra).join('&') : '') + '&order=year.desc.nullslast,id&limit=15').then(function (rows) {
          if (my !== seq || !$('#rd_list')) return
          $('#rd_list').innerHTML = rows.length ? rows.map(function (c, i) { return '<div class="cs-prow"><div><b>' + esc(c.company || c.title) + '</b><small>' + esc(c.title) + ' &middot; ' + esc((c.areas || []).join(', ')) + '</small></div>' + doneTag(c.id) + (c.id === mine ? '<span class="cs-tag sv">Picked</span>' : '<button class="sc-btn" data-pk="' + i + '">Pick</button>') + '</div>' }).join('') : '<p class="sc-st" style="padding:10px">No cases match.</p>'
          $('#rd_list').querySelectorAll('[data-pk]').forEach(function (b) { b.onclick = function () { b.disabled = true; rpc('round_set', { p_id: st.id, p_case: rows[+b.dataset.pk].id, p_ready: null }).then(function (s2) { rdSet(s2); RD.key = ''; rdRender() }, function (e) { b.disabled = false; alert(e.msg) }) } })
        })
      }
      var t; $('#rd_q').oninput = function () { clearTimeout(t); t = setTimeout(run, 300) }; run()
    })
  }
  // Partner-tab panel: start / rejoin / join a team round
  function roundPanel(A) {
    var box = $('#pt_round'); if (!box) return
    Promise.all([rpc('round_current'), rpc('round_open_teams')]).then(function (r) {
      var cur = r[0], open = r[1] || [], teamy = /TDM$/.test(CS.ev || '') || /TDM$/.test(A.event || '')
      box.innerHTML = '<div class="box"><h3>Practice round with ' + esc(A.name) + '</h3><div class="body">' +
        (cur ? '<p>You have a round in progress (' + esc(PHASE[cur.phase]) + ').</p><button class="sc-btn pri" id="rd_rejoin">Rejoin round</button>' :
          '<p>Each of you picks a case, you both tick <b>ready</b>, and prep starts together. When prep ends the cases disappear, you vote on who goes first, the judge gets 2 minutes to read, then you present and score each other.</p>' +
          (teamy ? '<div class="rd-warn">Team decision making events get <b>30 minutes of prep and 15 minutes to present</b>. Team up with another partner pair so you can practice as a team and nobody waits around.</div>' : '') +
          '<div class="sc-act"><button class="sc-btn' + (teamy ? '' : ' pri') + '" id="rd_solo">Start a 1 on 1 case</button><button class="sc-btn' + (teamy ? ' pri' : '') + '" id="rd_team">Start a team case (you + ' + esc(A.name.split(' ')[0]) + ' vs another pair)</button></div>' +
          (open.length ? '<h4>Team rounds looking for opponents</h4>' + open.map(function (o, i) { return '<div class="cs-jrow"><div><b>' + esc(o.names) + '</b>' + (o.case ? '<small class="mut"> &middot; ' + esc(o.case) + '</small>' : '') + '</div><button class="sc-btn pri" data-jt="' + i + '">Join with ' + esc(A.name.split(' ')[0]) + '</button></div>' }).join('') : '')) + '</div></div>'
      if ($('#rd_rejoin')) $('#rd_rejoin').onclick = function () { rdSet(cur); showRound() }
      if ($('#rd_solo')) $('#rd_solo').onclick = function () { startRound(false) }
      if ($('#rd_team')) $('#rd_team').onclick = function () { startRound(true) }
      box.querySelectorAll('[data-jt]').forEach(function (b) { b.onclick = function () { joinTeamRound(open[+b.dataset.jt].id) } })
    }, function () { box.innerHTML = '' })
  }

  // ----- case document, laid out like a printed DECA case -----
  var SCALES = { 3: [[0, 8], [9, 13], [14, 18], [19, 24]], 4: [[0, 5], [6, 10], [11, 14], [15, 18]], 5: [[0, 4], [5, 8], [9, 11], [12, 14]], 7: [[0, 3], [4, 6], [7, 8], [9, 10]] }
  function piScale(n, skillsMax) {
    if (SCALES[n]) return SCALES[n]
    var m = Math.max(4, Math.round((100 - skillsMax) / Math.max(1, n))), a = Math.round(m * .3), b = Math.round(m * .6), d = Math.round(m * .8)
    return [[0, a], [a + 1, b], [b + 1, d], [d + 1, m]]
  }
  function caseKind(c, E) { return { team: !!c.team, short: E.category === 'Principles of Business Administration' || c.event === 'PFL' } }
  function caseSkills(c, E) {
    var k = caseKind(c, E)
    var list = [['Critical Thinking', 'Reason effectively and use systems thinking.']]
    if (!k.short) list.push(['Problem Solving', 'Make judgments and decisions, and solve problems.'])
    list.push(k.team ? ['Communication and Collaboration', 'Communicate clearly and show evidence of collaboration.'] : ['Communication', 'Communicate clearly.'])
    list.push(['Creativity and Innovation', 'Show evidence of creativity.'])
    return list
  }
  function caseRows(c, E) {
    var k = caseKind(c, E), sk = caseSkills(c, E), sScale = k.short ? [[0, 1], [2, 3], [4, 5], [6, 7]] : [[0, 1], [2, 3], [4, 4], [5, 6]]
    var sMax = sScale[3][1] * (sk.length + 1), ps = piScale((c.pis || []).length, sMax)
    var rows = (c.pis || []).map(function (p, i) { return { key: 'p' + i, pi: i, label: p.t.replace(/\.\s*$/, '') + '?', scale: ps } })
    sk.forEach(function (s, i) { rows.push({ key: 's' + i, label: s[1].replace(/\.\s*$/, '') + '?', scale: sScale, skill: true }) })
    rows.push({ key: 'o', label: 'Overall impression and responses to the judge\'s questions', scale: sScale, skill: true })
    return rows
  }
  function caseTitle(E) {
    var n = (E.name || '').toUpperCase()
    if (/TEAM DECISION MAKING/.test(n)) return n.replace(/\s*TEAM DECISION MAKING/, '') + '<br>TEAM DECISION MAKING EVENT'
    return n + ' EVENT'
  }
  function caseCode(c) { return esc(c.event) + (c.year ? '-' + String(c.year).slice(-2) : '') }
  function caseLevel(c) { return c.level ? esc(c.level) + ' Event' + (c.event_no ? ' ' + esc(c.event_no) : '') : c.event_no ? 'Event #' + esc(c.event_no) : '' }
  function smallCaps(html, c) {
    if (!c.company || c.company.length < 3) return html
    var up = esc(c.company.toUpperCase()), re = new RegExp(up.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')
    return html.replace(re, '<span class="cd-sc">' + esc(c.company) + '</span>')
  }
  function caseQuestions(c) {
    if (c.judge_questions && c.judge_questions.length) return c.judge_questions
    return (c.judge || []).filter(function (p) { return /^\d{1,2}[.)]\s+.*\?\s*$/.test(p) }).map(function (p) { return p.replace(/^\d{1,2}[.)]\s+/, '') })
  }
  function caseParas(list, c, hl) {
    var out = '', inList = false
    ;(list || []).forEach(function (p) {
      var b = /^([•▪\-*]|\d{1,2}[.)])\s+/.exec(p)
      if (b) { if (!inList) { out += /^\d/.test(b[1]) ? '<ol class="cd-ol">' : '<ul class="cd-ul">'; inList = /^\d/.test(b[1]) ? 'ol' : 'ul' } out += '<li' + (hl && /\?\s*$/.test(p) ? ' class="cd-hq"' : '') + '>' + smallCaps(esc(p.slice(b[0].length)), c) + '</li>'; return }
      if (inList) { out += '</' + inList + '>'; inList = false }
      if (p.length < 70 && /[A-Z]{3}/.test(p) && p === p.toUpperCase()) { out += '<p class="cd-sub">' + esc(p) + '</p>'; return }
      out += '<p>' + smallCaps(esc(p), c) + '</p>'
    })
    if (inList) out += '</' + inList + '>'
    return out
  }
  function casePage(c, inner, n) {
    return '<section class="cd-page"><div class="cd-code">' + caseCode(c) + '<br>' + caseLevel(c) + '</div>' + inner +
      '<div class="cd-foot"><span>Case content &copy; DECA Inc. Reproduced for chapter practice only; do not post online.</span><span>' + n + '</span></div></section>'
  }
  // opts: { judge: include judge pages, form: include evaluation form, pts: {rowKey: points}, live: clickable form, logo: image url }
  function caseDoc(c, E, opts) {
    var k = caseKind(c, E), prep = k.team ? 30 : 10, pres = k.team ? 15 : 10, logo = opts.logo || 'logo2.png', pg = 1, html = ''
    var sitName = k.team ? 'Case Study Situation' : 'Event Situation'
    var area = c.area_raw || (c.areas || []).join(', ')
    var meta = '<div class="cd-meta"><b>CAREER CLUSTER</b><div>' + esc(E.cluster || '') + '</div>' + (c.pathway ? '<b>CAREER PATHWAY</b><div>' + esc(c.pathway) + '</div>' : '') + (area ? '<b>INSTRUCTIONAL AREA</b><div>' + esc(area) + '</div>' : '') + '</div>'
    var instr = ['The event will be presented to you through your reading of the 21<sup>st</sup> Century Skills, Performance Indicators and ' + sitName + '. You will have up to ' + prep + ' minutes to review this information and prepare your presentation. You may make notes to use during your presentation.',
      'You will have up to ' + pres + ' minutes to make your presentation to the judge (you may have more than one judge).' + (k.team ? ' All members of the team must participate in the presentation, as well as answer any questions.' : ''),
      'You will be evaluated on how well you demonstrate the 21<sup>st</sup> Century Skills and meet the performance indicators of this event.',
      'Turn in all of your notes and event materials when you have completed the event.']
    if (!opts.formOnly) html += casePage(c, '<div class="cd-top"><img src="' + esc(logo) + '" alt="DECA" class="cd-logo">' + meta + '</div>' +
      '<h2 class="cd-title">' + caseTitle(E) + '</h2><h2 class="cd-title">PARTICIPANT INSTRUCTIONS</h2><ul class="cd-ul">' + instr.map(function (x) { return '<li>' + x + '</li>' }).join('') + '</ul>' +
      '<h3 class="cd-h">21<sup>st</sup> CENTURY SKILLS</h3><ul class="cd-ul">' + caseSkills(c, E).map(function (s) { return '<li>' + esc(s[0]) + ' &ndash; ' + esc(s[1]) + '</li>' }).join('') + '</ul>' +
      '<h3 class="cd-h">PERFORMANCE INDICATORS</h3><ul class="cd-ul cd-pis">' + (c.pis || []).map(function (p) { return '<li>' + esc(p.t) + (opts.piTag ? opts.piTag(p) : '') + '</li>' }).join('') + '</ul>', pg++)
    if (!opts.formOnly && !opts.noSituation) html += casePage(c, '<h3 class="cd-h">' + sitName.toUpperCase() + '</h3><div class="cd-body">' + caseParas(c.situation, c) + '</div>', pg++)
    if (opts.judge) {
      var qs = c.judge_questions || [], jt = (c.judge || []).join(' ').toLowerCase()
      var qIn = qs.length && qs.every(function (q) { return jt.indexOf(q.toLowerCase().slice(0, 25)) >= 0 })
      html += casePage(c, '<h2 class="cd-title">JUDGE INSTRUCTIONS</h2><h3 class="cd-h">DIRECTIONS, PROCEDURES AND JUDGE ROLE</h3><div class="cd-body"><p>In preparation for this event, review the following with the other judges:</p><ol class="cd-ol"><li>Participant Instructions, 21<sup>st</sup> Century Skills and Performance Indicators</li><li>' + sitName + '</li><li>Judge Role-Play Characterization<br>Allow the participant' + (k.team ? ' team' : '') + ' to present without interruption, unless you are asked to respond. The information you provide and the questions you ask should be the same for every participant.</li><li>Judge Evaluation Form<br>Please use a critical and consistent eye in rating each participant.</li></ol></div>' +
        '<h3 class="cd-h">JUDGE ROLE-PLAY CHARACTERIZATION</h3><div class="cd-body">' + (caseParas(c.judge, c, opts.hlQ) || '<p><i>The judge characterization is not included in this copy of the case.</i></p>') +
        (qs.length && !qIn ? '<p>During the course of the role-play, you are to ask the following questions of each participant:</p><ol class="cd-ol">' + qs.map(function (q) { return '<li' + (opts.hlQ ? ' class="cd-hq"' : '') + '>' + smallCaps(esc(q), c) + '</li>' }).join('') + '</ol>' : '') + '</div>', pg++)
    }
    if (opts.form) {
      var rows = caseRows(c, E), pts = opts.pts || {}, tot = 0, max = 0
      var row = function (r, i) {
        var v = pts[r.key]; if (v != null) tot += v; max += r.scale[3][1]
        return '<tr><td class="cd-n">' + (i + 1) + '.</td><td class="cd-l">' + esc(r.label) + '</td>' + r.scale.map(function (rg, lv) {
          var nums = []; for (var x = rg[0]; x <= rg[1]; x++) nums.push(opts.live ? '<button type="button" class="cd-pt' + (v === x ? ' on' : '') + '" data-row="' + r.key + '" data-v="' + x + '">' + x + '</button>' : (v === x ? '<b class="cd-pt on">' + x + '</b>' : x))
          return '<td class="cd-r' + (v != null && v >= rg[0] && v <= rg[1] ? ' sel' : '') + '">' + nums.join(opts.live ? '<span class="cd-dash">-</span>' : '-') + '</td>'
        }).join('') + '<td class="cd-js">' + (v == null ? '' : v) + '</td></tr>'
      }
      var pr = rows.filter(function (r) { return !r.skill }), sr = rows.filter(function (r) { return r.skill })
      var body = pr.map(row).join(''), body2 = sr.map(function (r, i) { return row(r, i + pr.length) }).join('')
      html += casePage(c, '<div class="cd-top"><img src="' + esc(logo) + '" alt="DECA" class="cd-logo"></div><div class="cd-fh"><div><b>' + esc((E.name || '').toUpperCase()) + '<br>' + esc(c.year || '') + '</b><br><br><b>JUDGE\'S EVALUATION FORM</b><br>' + caseLevel(c).toUpperCase() + (area ? '<br><br><b>INSTRUCTIONAL AREA:</b><br>' + esc(area) : '') + '</div><div>Participant: <span class="cd-line">' + esc(opts.who || '') + '</span><br><br>ID Number: <span class="cd-line">' + esc(opts.sid || '') + '</span></div></div>' +
        (opts.live && !opts.other ? '<p class="cd-tip">Rate yourself like a judge: click a number in each row.</p>' : '') +
        '<table class="cd-form"><thead><tr><th colspan="2">Did the participant' + (k.team ? ' team' : '') + ':</th><th>Little/No<br>Value</th><th>Below<br>Expectations</th><th>Meets<br>Expectations</th><th>Exceeds<br>Expectations</th><th>Judged<br>Score</th></tr></thead>' +
        '<tbody><tr class="cd-band"><td colspan="7">PERFORMANCE INDICATORS</td></tr>' + body + '<tr class="cd-band"><td colspan="7">21<sup>st</sup> CENTURY SKILLS</td></tr>' + body2 +
        '<tr class="cd-tot"><td colspan="6">TOTAL SCORE</td><td id="cd_total">' + (Object.keys(pts).length ? tot : '') + '</td></tr></tbody></table>', pg++)
    }
    return html
  }
  var CASE_CSS = '.cd-page{background:#fff;color:#000;width:100%;max-width:816px;margin:0 auto 22px;padding:48px 64px 70px;position:relative;box-shadow:0 1px 4px rgba(0,0,0,.18);font-family:"Times New Roman",Times,serif;font-size:16px;line-height:1.25;min-height:600px}' +
    '.cd-code{position:absolute;top:22px;right:40px;text-align:right;font:12px/1.25 Arial,Helvetica,sans-serif}' +
    '.cd-top{display:flex;align-items:flex-start;gap:30px;margin:14px 0 18px}.cd-logo{width:220px;max-width:42%;margin-top:6px}' +
    '.cd-meta{flex:1;padding-left:8px}.cd-meta b{display:block;font:bold 14px Arial,Helvetica,sans-serif;margin-top:10px}.cd-meta b:first-child{margin-top:0}.cd-meta div{font-size:15px}' +
    '.cd-title{text-align:center;font:bold 17px/1.3 Arial,Helvetica,sans-serif;margin:22px 0 14px}' +
    '.cd-h{font:bold 15px Arial,Helvetica,sans-serif;border-bottom:1px solid #000;padding-bottom:3px;margin:22px 0 12px}' +
    '.cd-ul{list-style:square;margin:0 0 6px;padding-left:22px}.cd-ul li,.cd-ol li{margin:0 0 3px;padding-left:4px}.cd-ol{margin:0 0 12px;padding-left:26px}' +
    '.cd-body p{margin:0 0 16px}.cd-body p.cd-sub{font:bold 14px Arial,Helvetica,sans-serif;margin:18px 0 8px}.cd-sc{font-variant:small-caps}' +
    '.cd-foot{position:absolute;left:64px;right:48px;bottom:22px;display:flex;justify-content:space-between;gap:20px;font:10px Arial,Helvetica,sans-serif}' +
    '.cd-fh{display:flex;justify-content:space-between;gap:20px;font:13px/1.35 Arial,Helvetica,sans-serif;margin-bottom:18px}.cd-line{display:inline-block;min-width:180px;border-bottom:1px solid #000}' +
    '.cd-form{width:100%;border-collapse:collapse;font:12px Arial,Helvetica,sans-serif}.cd-form th{font-weight:normal;border:1px solid #000;padding:3px 4px;text-align:center}.cd-form th:first-child{text-align:left;font-size:14px;border:0}' +
    '.cd-form td{border:1px solid #000;padding:5px 4px;text-align:center;vertical-align:middle}.cd-form .cd-n{width:26px;font-weight:bold;text-align:left}.cd-form .cd-l{text-align:left;width:36%}' +
    '.cd-band td{background:#1f5aa6;color:#fff;font-weight:bold;text-align:left}.cd-tot td{background:#dbeef6;font-weight:bold;font-size:15px;text-align:right}.cd-tot td:last-child{text-align:center}' +
    '.cd-js{width:52px;font-weight:bold;font-size:14px}.cd-r.sel{background:#fff6d6}.cd-pt{font:inherit;border:0;background:none;padding:2px 3px;cursor:pointer;border-radius:3px;color:#000}.cd-pt:hover{background:#e3ecfa}.cd-pt.on{background:#1f5aa6;color:#fff}' +
    '.cd-dash{color:#999}.cd-tip{font:13px Arial,Helvetica,sans-serif;color:#555;margin:0 0 8px}' +
    '@media(max-width:700px){.cd-page{padding:40px 16px 64px;font-size:15px}.cd-foot{left:16px;right:16px}.cd-top{flex-direction:column;gap:10px}.cd-fh{flex-direction:column;gap:12px}' +
    /* score sheet becomes one card per row on phones */
    '.cd-form{font-size:12px}.cd-form,.cd-form tbody{display:block;width:100%}.cd-form thead{display:block}.cd-form thead tr{display:block}.cd-form thead th{display:none}.cd-form thead th:first-child{display:block;padding:0 0 6px}' +
    '.cd-form tr{display:flex;flex-wrap:wrap;border:1px solid #000;border-top:0}.cd-form tbody tr:first-child{border-top:1px solid #000}' +
    '.cd-form td{border:0;padding:6px 4px}.cd-form .cd-n{width:30px;flex:0 0 30px;padding:8px 2px 4px 8px}.cd-form .cd-l{width:auto;flex:0 0 calc(100% - 30px);padding:8px 8px 4px 4px;font-size:13px}' +
    '.cd-form .cd-r{flex:1 1 0;min-width:0;border-top:1px solid #ccc;border-right:1px solid #ccc;padding:4px 2px 6px;line-height:1.9}' +
    '.cd-form .cd-r:before{display:block;font-size:9.5px;line-height:1.2;color:#555;margin-bottom:2px}.cd-form td:nth-child(3):before{content:"Little/No value"}.cd-form td:nth-child(4):before{content:"Below"}.cd-form td:nth-child(5):before{content:"Meets"}.cd-form td:nth-child(6):before{content:"Exceeds"}' +
    '.cd-form .cd-js{flex:none;width:44px;border-top:1px solid #ccc;display:flex;align-items:center;justify-content:center;font-size:15px}' +
    '.cd-form .cd-band td,.cd-form .cd-tot td{flex:1 1 auto}.cd-form .cd-tot td:last-child{flex:none;width:56px}.cd-pt{padding:5px 6px;font-size:14px;min-width:26px}.cd-dash{display:none}}' +
    '@page{size:letter;margin:.5in .65in .55in}' +
    '@media print{body{background:#fff!important;padding:0!important;margin:0!important}' +
    '.cd-page{box-shadow:none;margin:0;padding:0;max-width:none;width:auto;min-height:0;position:static;break-after:page;page-break-after:always;font-size:12pt}' +
    '.cd-page:last-child{break-after:auto;page-break-after:auto}' +
    '.cd-code{position:static;float:none;text-align:right;margin:0 0 6px;font-size:9pt}.cd-top{margin-top:0;break-inside:avoid}.cd-logo{width:200px}' +
    '.cd-foot{position:static;display:flex;margin-top:16px;padding-top:4px;border-top:1px solid #bbb;font-size:7.5pt;color:#444}' +
    '.cd-h{break-after:avoid;page-break-after:avoid}.cd-title{break-after:avoid}.cd-body p,.cd-ul li,.cd-ol li{orphans:3;widows:3}' +
    '.cd-ul li,.cd-ol li{break-inside:avoid}.cd-form{font-size:9pt}.cd-form tr{break-inside:avoid;page-break-inside:avoid}.cd-form thead{display:table-header-group}' +
    '.cd-form td{padding:4px 3px}.cd-pt{padding:0 1px;background:none!important;color:#000!important}.cd-pt.on{outline:1.5px solid #000;border-radius:50%}.cd-dash{color:#000}' +
    '.cd-band td,.cd-tot td{-webkit-print-color-adjust:exact;print-color-adjust:exact}.cd-r.sel{background:none}.cd-hq{background:none;box-shadow:none;border-left:0;padding-left:0!important}.cd-tag,.cd-tip{display:none}}'
  function ratingLevels(c, E, pts) {
    var lv = {}; caseRows(c, E).forEach(function (r) { if (r.pi == null || pts[r.key] == null) return; r.scale.forEach(function (rg, i) { if (pts[r.key] >= rg[0] && pts[r.key] <= rg[1]) lv[r.pi] = i }) }); return lv
  }
  // mode: undefined (practice it yourself) or { judge: true } (score your partner on this case)
  function showCase(id, mode) {
    var judging = !!(mode && mode.judge), PT = CS.partner && CS.partner.active
    if (!judging) mark('case', id)
    var head = csShell('')
    h(head + '<div class="sc-load">Loading case...</div>'); csWire()
    Promise.all([rest('cases?select=*&id=eq.' + encodeURIComponent(id)), csLoad()]).then(function (r) {
      PT = CS.partner && CS.partner.active
      if (judging && !PT) judging = false
      var c = r[0][0]; if (!c) { h(head + '<div class="box"><div class="body">This case is no longer in the library.</div></div>'); csWire(); return }
      var E = evInfo(c.event) || { name: c.event, cluster: '', category: '' }, k = caseKind(c, E), prep = k.team ? 30 : 10, pres = k.team ? 15 : 10
      var P = {}; piStats().forEach(function (p) { P[p.code] = p })
      var pr = CS.prac[c.id] || { saved: false, times: 0, ratings: {}, notes: '' }
      var mine = (pr.ratings && pr.ratings.pts) ? Object.assign({}, pr.ratings.pts) : {}
      var pts = judging ? {} : mine, showJ = judging, viewing = null, scores = []
      var piTag = function (p) { var s = !judging && p.c && P[p.c]; return p.c ? ' <a href="#" class="cd-tag" data-pi="' + esc(p.c) + '" title="Open in PI Study">' + esc(p.c) + (s ? ' &middot; ' + s.status : '') + '</a>' : '' }
      var draw = function () {
        var shown = viewing ? viewing.pts : pts
        $('#cs_doc').innerHTML = caseDoc(c, E, { other: judging, hlQ: judging, judge: showJ, form: true, live: !viewing, pts: shown, piTag: piTag, who: judging ? PT.name : st.user.name, sid: judging ? '' : st.user.sid })
        main.querySelectorAll('[data-pi]').forEach(function (a) { a.onclick = function (ev) { ev.preventDefault(); if (P[a.dataset.pi]) showPI(a.dataset.pi); else { CS.f.pi = a.dataset.pi; CS.page = 0; showCases('all') } } })
        main.querySelectorAll('.cd-pt[data-row]').forEach(function (b) { b.onclick = function () { var k2 = b.dataset.row, v = +b.dataset.v; if (pts[k2] === v) delete pts[k2]; else pts[k2] = v; var y = window.scrollY; draw(); window.scrollTo(0, y) } })
        var vb = $('#cs_viewing'); if (vb) vb.innerHTML = viewing ? '<div class="cs-view">Showing <b>' + esc(viewing.by) + '</b>\'s scores from ' + esc(new Date(viewing.at).toLocaleDateString()) + ' on the form. <button class="sc-btn" id="cs_mine">Back to my own scoring</button></div>' : ''
        if ($('#cs_mine')) $('#cs_mine').onclick = function () { viewing = null; draw() }
      }
      var tally = function () { var rows = caseRows(c, E), tot = 0, max = 0, n = 0; rows.forEach(function (r2) { max += r2.scale[3][1]; if (pts[r2.key] != null) { tot += pts[r2.key]; n++ } }); return { tot: tot, max: max, n: n, rows: rows.length } }
      var after = judging
        ? '<div class="box cs-after"><h3>Judging ' + esc(PT.name) + '</h3><div class="body"><p class="sc-sub">Read the judge pages, run the role-play with ' + esc(PT.name) + ', then score each row on the evaluation form above. Your score and comments go to them and count as a practice of this case.</p>' +
          fbForm('csf_', null, PT.name.split(' ')[0]) +
          '<div class="sc-act"><button class="sc-btn pri" id="cs_submit">Send score to ' + esc(PT.name) + '</button><span id="cs_msg" class="sc-st"></span></div></div></div>'
        : '<div id="cs_scores"></div><div class="box cs-after"><h3>After you present</h3><div class="body"><p class="sc-sub">Score yourself on the evaluation form above, add notes, then mark the case practiced. Your score and notes are saved to your account.</p>' +
          '<textarea id="cs_notes" rows="3" placeholder="Notes: what to do better next time">' + esc(pr.notes || '') + '</textarea>' +
          '<div class="sc-act"><button class="sc-btn pri" id="cs_done">Mark practiced' + (pr.times ? ' (done ' + pr.times + 'x)' : '') + '</button><span id="cs_msg" class="sc-st"></span></div></div></div>'
      h(head + '<style>' + CASE_CSS + '</style>' + (judging ? '<div class="cs-judgebar">Judge mode: you are scoring <b>' + esc(PT.name) + '</b>. Judge pages are showing; don\'t let them see this screen.</div>' : '') +
        '<div class="cs-bar"><button class="sc-btn" id="cs_back">&larr; Back</button><button class="sc-btn pri" id="cs_timer">Start ' + prep + '-min prep</button><span id="cs_clock" class="cs-clock"></span>' +
        '<button class="sc-btn" id="cs_rev">' + (showJ ? 'Hide judge pages' : 'Show judge pages') + '</button>' + (judging ? '' : '<button class="sc-btn" id="cs_save">' + (pr.saved ? 'Saved &#10003;' : 'Save for later') + '</button>') +
        (PT && !judging ? '<button class="sc-btn" id="cs_judge">Judge ' + esc(PT.name.split(' ')[0]) + ' on this case</button>' : '') + (judging ? '<button class="sc-btn" id="cs_self">Practice it myself</button>' : '') +
        '<button class="sc-btn" id="cs_print">Print</button><button class="sc-btn" id="cs_dl">Download</button></div><div id="cs_viewing"></div>' +
        '<div class="cs-docwrap" id="cs_doc"></div>' + after)
      csWire(); draw()
      $('#cs_back').onclick = function () { history.length > 1 ? history.back() : showCases() }
      $('#cs_rev').onclick = function () { showJ = !showJ; this.textContent = showJ ? 'Hide judge pages' : 'Show judge pages'; draw(); if (showJ) { var pgs = main.querySelectorAll('.cd-page'); if (pgs[2]) pgs[2].scrollIntoView({ behavior: 'smooth' }) } }
      if ($('#cs_judge')) $('#cs_judge').onclick = function () { showCase(c.id, { judge: true }) }
      if ($('#cs_self')) $('#cs_self').onclick = function () { showCase(c.id) }
      var phase = 0, end = 0
      $('#cs_timer').onclick = function () {
        clearInterval(timerId); phase = phase === 1 ? 2 : 1; end = Date.now() + (phase === 1 ? prep : pres) * 60000
        this.textContent = phase === 1 ? 'Start presentation (' + pres + ' min)' : 'Restart prep'
        if (phase === 2) phase = 0
        var tick = function () { var c2 = $('#cs_clock'); if (!c2) return clearInterval(timerId); var ms = end - Date.now(); c2.textContent = (ms >= 0 ? '' : '+') + fmt(Math.abs(ms)); c2.classList.toggle('over', ms < 0) }
        timerId = setInterval(tick, 1000); tick()
      }
      $('#cs_print').onclick = function () { window.print() }
      $('#cs_dl').onclick = function () { downloadCase(c, E, showJ) }
      if (judging) {
        $('#cs_submit').onclick = function () {
          var t = tally(), b = this
          var fb = fbRead('csf_'), bad = sheetCheck(c, E, pts, fb); if (bad) { $('#cs_msg').textContent = bad; return }
          b.disabled = true
          rpc('partner_submit_judging', { p_case_id: c.id, p_presenter: PT.user_id, p_pts: pts, p_total: t.n ? t.tot : null, p_max: t.max, p_feedback: fb }).then(function () {
            $('#cs_msg').textContent = 'Sent to ' + PT.name + (t.n ? ': ' + t.tot + ' / ' + t.max : '') + '.'; b.textContent = 'Sent ✓'
          }, function (e) { b.disabled = false; $('#cs_msg').textContent = 'Could not send: ' + (e.msg || '') })
        }
        return
      }
      var save = function (patch) { var body = Object.assign({ user_id: uid(), case_id: c.id, saved: pr.saved, times: pr.times || 0, ratings: pr.ratings || {}, notes: pr.notes || null, practiced_at: pr.practiced_at || null, updated_at: new Date().toISOString() }, patch); return upsert('case_practice', body, 'user_id,case_id').then(function () { pr = CS.prac[c.id] = body }) }
      $('#cs_save').onclick = function () { var b = this; save({ saved: !pr.saved }).then(function () { b.innerHTML = pr.saved ? 'Saved &#10003;' : 'Save for later' }, function (e) { alert('Could not save: ' + (e.msg || '')) }) }
      $('#cs_done').onclick = function () {
        var t = tally(), b = this; b.disabled = true
        var rt = { pts: pts, levels: ratingLevels(c, E, pts), total: t.n ? t.tot : null, max: t.max }
        save({ ratings: rt, notes: $('#cs_notes').value.trim() || null, times: (pr.times || 0) + 1, practiced_at: new Date().toISOString(), saved: false }).then(function () {
          b.disabled = false; b.textContent = 'Mark practiced (done ' + pr.times + 'x)'
          $('#cs_msg').textContent = t.n ? 'Saved: ' + t.tot + ' / ' + t.max + (t.n < t.rows ? ' (' + (t.rows - t.n) + ' rows not scored)' : '') + '. Quiz any PI you scored low in the PI Study Center.' : 'Saved. Tip: score yourself on the form next time.'
        }, function (e) { b.disabled = false; $('#cs_msg').textContent = 'Could not save: ' + (e.msg || '') })
      }
      // scores partners gave me on this case
      rest('case_judgings?select=id,judge,pts,total,max,comments,created_at&presenter=eq.' + uid() + '&case_id=eq.' + encodeURIComponent(c.id) + '&order=created_at.desc').then(function (J) {
        scores = J; var box = $('#cs_scores'); if (!box || !J.length) return
        var nm = function (j) { return PT && j.judge === PT.user_id ? PT.name : 'A former partner' }
        box.innerHTML = '<div class="box"><h3>Scores from your partner</h3><div class="body">' + J.map(function (j, i) {
          return '<div class="cs-jrow"><div><b>' + esc(nm(j)) + '</b> &middot; ' + esc(new Date(j.created_at).toLocaleDateString()) + (j.total != null ? ' &middot; <b>' + j.total + ' / ' + j.max + '</b>' : '') + (j.comments ? '<div class="cs-jc">' + esc(j.comments) + '</div>' : '') + '</div>' +
            (Object.keys(j.pts || {}).length ? '<button class="sc-btn" data-jv="' + i + '">Show on form</button>' : '') + '</div>'
        }).join('') + '</div></div>'
        box.querySelectorAll('[data-jv]').forEach(function (b) { b.onclick = function () { var j = scores[+b.dataset.jv]; viewing = { pts: j.pts || {}, by: nm(j), at: j.created_at }; draw(); var pgs = main.querySelectorAll('.cd-page'); if (pgs.length) pgs[pgs.length - 1].scrollIntoView({ behavior: 'smooth' }) } })
      }, function () {})
    }, csErr)
  }
  // ----- partner tab -----
  function csPartner() {
    var head = csShell('partner'), PR = CS.partner || { incoming: [], outgoing: [] }, A = PR.active
    if (!A) {
      h(head + '<div class="box"><h3>Practice partner</h3><div class="body"><p>Pair up with another student to see each other\'s cases and judge each other\'s role-plays. You can have one partner at a time.</p>' +
        (PR.incoming.length ? '<h4>Requests for you</h4>' + PR.incoming.map(function (x, i) { return '<div class="cs-jrow"><div><b>' + esc(x.name) + '</b>' + (x.event ? ' &middot; ' + esc(x.event) : '') + ' wants to be your partner</div><span><button class="sc-btn pri" data-acc="' + i + '">Accept</button> <button class="sc-btn" data-dec="' + i + '">Decline</button></span></div>' }).join('') : '') +
        (PR.outgoing.length ? '<h4>Waiting for an answer</h4>' + PR.outgoing.map(function (x, i) { return '<div class="cs-jrow"><div>You asked <b>' + esc(x.name) + '</b></div><button class="sc-btn" data-can="' + i + '">Cancel</button></div>' }).join('') : '') +
        '<h4>Pick a partner</h4><input id="pt_q" class="cs-in" placeholder="Search by name"> <span id="pt_msg" class="sc-st"></span><div id="pt_list" class="cs-plist"><div class="sc-load" style="padding:20px">Loading students...</div></div></div></div>')
      csWire()
      var redo = function () { csLoad().then(csPartner) }
      main.querySelectorAll('[data-acc]').forEach(function (b) { b.onclick = function () { rpc('partner_respond', { p_id: PR.incoming[+b.dataset.acc].id, p_accept: true }).then(redo, function (e) { alert(e.msg); redo() }) } })
      main.querySelectorAll('[data-dec]').forEach(function (b) { b.onclick = function () { rpc('partner_respond', { p_id: PR.incoming[+b.dataset.dec].id, p_accept: false }).then(redo, redo) } })
      main.querySelectorAll('[data-can]').forEach(function (b) { b.onclick = function () { rpc('partner_end', { p_id: PR.outgoing[+b.dataset.can].id }).then(redo, redo) } })
      rpc('partner_directory').then(function (D) {
        D = D || []
        var draw = function () {
          var q = ($('#pt_q').value || '').toLowerCase().trim(), v = D.filter(function (x) { return !q || (x.name + ' ' + (x.event || '')).toLowerCase().indexOf(q) >= 0 })
          v.sort(function (a2, b2) { return (a2.event === CS.ev ? 0 : 1) - (b2.event === CS.ev ? 0 : 1) || (a2.taken ? 1 : 0) - (b2.taken ? 1 : 0) || a2.name.localeCompare(b2.name) })
          $('#pt_list').innerHTML = v.length ? v.map(function (x) {
            var btn = x.taken ? '<span class="cs-tag">Has a partner</span>' : x.asked ? '<span class="cs-tag sv">Request sent</span>' : '<button class="sc-btn ' + (x.asked_me ? 'pri' : '') + '" data-ask="' + esc(x.id) + '">' + (x.asked_me ? 'Accept' : 'Ask') + '</button>'
            return '<div class="cs-prow' + (x.taken ? ' off' : '') + '"><span class="cs-av" style="background:hsl(' + hue(x.name) + ',60%,90%);color:hsl(' + hue(x.name) + ',55%,30%)">' + esc(x.name.split(/\s+/).map(function (w) { return w[0] || '' }).join('').slice(0, 2).toUpperCase()) + '</span><div><b>' + esc(x.name) + '</b><small>' + (x.event ? esc(x.event) + (evInfo(x.event) ? ' &middot; ' + esc(evInfo(x.event).name) : '') + (x.event === CS.ev ? ' &middot; same event as you' : '') : 'No event set') + '</small></div>' + btn + '</div>'
          }).join('') : '<p class="sc-st" style="padding:10px">No students match.</p>'
          $('#pt_list').querySelectorAll('[data-ask]').forEach(function (b) { b.onclick = function () {
            b.disabled = true; $('#pt_msg').textContent = 'Sending...'
            rpc('partner_request_user', { p_user: b.dataset.ask }).then(function (st2) { $('#pt_msg').textContent = st2 === 'active' ? 'You are now partners!' : 'Request sent.'; redo() }, function (e) { b.disabled = false; $('#pt_msg').textContent = e.msg || 'Could not send.' })
          } })
        }
        $('#pt_q').oninput = draw; draw()
      }, function (e) { $('#pt_list').innerHTML = '<p class="sc-st" style="padding:10px">Could not load students: ' + esc(e.msg || '') + '</p>' })
      return
    }
    h(head + '<div class="sc-load">Loading ' + esc(A.name) + '\'s cases...</div>'); csWire()
    Promise.all([rest('case_assignments?select=case_id,note,due_on,assigned_at&user_id=eq.' + A.user_id), rest('case_practice?select=case_id,saved,practiced_at,times,ratings&user_id=eq.' + A.user_id),
      rest('case_judgings?select=id,case_id,presenter,judge,total,max,comments,created_at&or=(presenter.eq.' + uid() + ',judge.eq.' + uid() + ')&order=created_at.desc&limit=60')]).then(function (r) {
      var asg = r[0], prac = r[1], J = r[2], pm = {}; prac.forEach(function (p) { pm[p.case_id] = p })
      var ids = {}; asg.forEach(function (a) { ids[a.case_id] = 1 }); prac.forEach(function (p) { if (p.saved || p.practiced_at) ids[p.case_id] = 1 }); J.forEach(function (j) { ids[j.case_id] = 1 })
      var list = Object.keys(ids)
      return (list.length ? rest('cases?select=' + CASE_LIST + '&id=in.(' + list.map(function (x) { return encodeURIComponent('"' + x + '"') }).join(',') + ')') : Promise.resolve([])).then(function (rows) {
        var byId = {}; rows.forEach(function (c) { byId[c.id] = c })
        var card = function (c, extra) { return '<div class="cs-card pt"><div class="cs-ct"><b>' + esc(c.company || c.title) + '</b><span>' + esc(c.title) + '</span></div><p>' + esc(c.summary || '') + '</p>' + (extra || '') + (pm[c.id] && pm[c.id].practiced_at ? '<div class="cs-tags"><span class="cs-tag ok">&#10003; ' + esc(A.name.split(' ')[0]) + ' has done this</span></div>' : '') + doneTag(c.id).replace('Done ', 'You did this ') + '<div class="sc-act" style="margin:4px 0 0"><button class="sc-btn pri" data-jd="' + esc(c.id) + '">Judge ' + esc(A.name.split(' ')[0]) + '</button><button class="sc-btn" data-op="' + esc(c.id) + '">Open</button></div></div>' }
        var openAsg = asg.filter(function (a) { var p = pm[a.case_id]; return !(p && p.practiced_at && Date.parse(p.practiced_at) >= Date.parse(a.assigned_at)) && byId[a.case_id] })
        var saved = prac.filter(function (p) { return p.saved && !p.practiced_at && byId[p.case_id] })
        var got = J.filter(function (j) { return j.presenter === uid() }), gave = J.filter(function (j) { return j.judge === uid() })
        var jt = function (L, who) { return L.length ? '<table class="sc-t"><thead><tr><th>Case</th><th>Score</th><th>Comments</th><th>When</th></tr></thead><tbody>' + L.map(function (j) { var c = byId[j.case_id] || { title: j.case_id }; return '<tr data-case="' + esc(j.case_id) + '"><td><b>' + esc(c.company || c.title) + '</b><small>' + esc(c.title) + '</small></td><td>' + (j.total != null ? j.total + ' / ' + j.max : '-') + '</td><td>' + esc(j.comments || '') + '</td><td>' + agoD((Date.now() - Date.parse(j.created_at)) / DAY) + '</td></tr>' }).join('') + '</tbody></table>' : '<p class="sc-st">' + who + '</p>' }
        h(head + '<div class="box"><h3>Your partner: ' + esc(A.name) + '</h3><div class="body"><p>' + (A.event ? esc(A.name) + '\'s event is <b>' + esc(A.event) + '</b>' + (evInfo(A.event) ? ' (' + esc(evInfo(A.event).name) + ')' : '') + '. ' : '') + 'Pick a case below and click <b>Judge</b> to run the role-play with them and score it. On any case page you can also click <b>Judge ' + esc(A.name.split(' ')[0]) + ' on this case</b>.</p>' +
          '<div class="sc-act">' + (A.event && evInfo(A.event) && evInfo(A.event).n ? '<button class="sc-btn" id="pt_ev">Browse ' + esc(A.event) + ' cases</button>' : '') + '<button class="sc-btn" id="pt_end">End partnership</button></div></div></div>' +
          '<div id="pt_round"></div><h3 class="cs-h">Assigned to ' + esc(A.name) + ' (' + openAsg.length + ')</h3>' + (openAsg.length ? '<div class="cs-grid">' + openAsg.map(function (a) { return card(byId[a.case_id], '<div class="cs-tags">' + asgTag(a) + '</div>' + (a.note ? '<div class="cs-why">Note: ' + esc(a.note) + '</div>' : '')) }).join('') + '</div>' : '<p class="sc-st">Nothing assigned right now.</p>') +
          '<h3 class="cs-h">' + esc(A.name) + '\'s saved cases (' + saved.length + ')</h3>' + (saved.length ? '<div class="cs-grid">' + saved.map(function (p) { return card(byId[p.case_id]) }).join('') + '</div>' : '<p class="sc-st">Nothing saved.</p>') +
          '<h3 class="cs-h">Scores ' + esc(A.name) + ' gave you</h3>' + jt(got, 'No scores yet. Ask them to judge you on a case.') +
          '<h3 class="cs-h">Scores you gave ' + esc(A.name) + '</h3>' + jt(gave, 'You have not judged them yet.'))
        csWire(); wireCards()
        main.querySelectorAll('[data-jd]').forEach(function (b) { b.onclick = function (ev) { ev.stopPropagation(); showCase(b.dataset.jd, { judge: true }) } })
        main.querySelectorAll('[data-op]').forEach(function (b) { b.onclick = function (ev) { ev.stopPropagation(); showCase(b.dataset.op) } })
        if ($('#pt_ev')) $('#pt_ev').onclick = function () { CS.f = { q: '', cluster: '', category: '', event: A.event, area: '', pi: '', y1: '', y2: '', level: '', fresh: false, saved: false, sort: 'new' }; CS.page = 0; showCases('all') }
        roundPanel(A)
        $('#pt_end').onclick = function () { if (!confirm('End your partnership with ' + A.name + '? Scores you already gave each other are kept.')) return; rpc('partner_end', { p_id: null }).then(function () { csLoad().then(csPartner) }, function (e) { alert(e.msg) }) }
      })
    }).catch(csErr)
  }
  function downloadCase(c, E, judge) {
    var logo = new URL('logo2.png', location.href).href
    var out = '<html><head><meta charset="utf-8"><title>' + esc(caseCode(c).replace(/&[^;]+;/g, '') + ' ' + (c.company || '')) + '</title><style>body{background:#eee;margin:0;padding:24px 0}' + CASE_CSS + '</style></head><body>' +
      caseDoc(c, E, { judge: judge, form: judge, logo: logo }) + '</body></html>'
    download((judge ? 'JUDGE-' : '') + c.title.replace(/[^A-Za-z0-9]+/g, '_') + '.html', out)
  }

  // ---------- calculator ----------
  var calc = { cur: '0', acc: null, op: null, fresh: true }
  function toggleCalc() { var c = $('#calc'); c.hidden ? openCalc() : closeCalc() }
  function closeCalc() { $('#calc').hidden = true }
  function openCalc() {
    var c = $('#calc'); c.hidden = false
    var keys = ['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', 'C', '+']
    c.innerHTML = '<div class="cbar" id="cbar">Calculator <button class="x" id="cx">X</button></div><div class="scr"><div class="ex" id="cx2"></div><div id="cs">' + calc.cur + '</div></div><div class="keys">' +
      keys.map(function (k) { return '<button data-k="' + k + '">' + (k === '*' ? '&times;' : k === '/' ? '&divide;' : k === '-' ? '&minus;' : k) + '</button>' }).join('') +
      '<button class="eq" data-k="=">=</button><button data-k="r">&radic;</button></div>'
    $('#cx').onclick = closeCalc
    c.onclick = function (ev) { var b = ev.target.closest ? ev.target.closest('[data-k]') : null; if (b) { press(b.dataset.k); ev.preventDefault() } }
    show()
    var bar = $('#cbar'), sx, sy, ox, oy, drag = false
    bar.onpointerdown = function (ev) { if (ev.target.id === 'cx') return; drag = true; sx = ev.clientX; sy = ev.clientY; var r = c.getBoundingClientRect(); ox = r.left; oy = r.top; bar.setPointerCapture(ev.pointerId); ev.preventDefault() }
    bar.onpointermove = function (ev) { if (!drag) return; c.style.left = Math.max(0, Math.min(window.innerWidth - 60, ox + ev.clientX - sx)) + 'px'; c.style.top = Math.max(0, Math.min(window.innerHeight - 40, oy + ev.clientY - sy)) + 'px' }
    bar.onpointerup = bar.onpointercancel = function () { drag = false }
  }
  document.addEventListener('keydown', function (ev) {
    var tg = ev.target || {}
    if ($('#calc').hidden || /TEXTAREA|SELECT/.test(tg.tagName || '') || (tg.tagName === 'INPUT' && tg.type !== 'radio' && tg.type !== 'checkbox')) return
    var k = ev.key
    if (/^[0-9+\-*\/.]$/.test(k)) press(k)
    else if (k === 'Enter' || k === '=') { press('='); ev.preventDefault() }
    else if (k === 'Escape' || k === 'c' || k === 'C') k === 'Escape' ? closeCalc() : press('C')
  })
  function press(k) {
    var apply = function () { var a = parseFloat(calc.acc), b = parseFloat(calc.cur), r = b; if (calc.op === '+') r = a + b; if (calc.op === '-') r = a - b; if (calc.op === '*') r = a * b; if (calc.op === '/') r = b === 0 ? NaN : a / b; calc.cur = isFinite(r) ? String(+r.toPrecision(12)) : 'Error' }
    if (calc.cur === 'Error' && k !== 'C') calc = { cur: '0', acc: null, op: null, fresh: true }
    if (/^\d$/.test(k)) { calc.cur = (calc.fresh || calc.cur === '0') ? k : calc.cur + k; calc.fresh = false }
    else if (k === '.') { if (calc.fresh) { calc.cur = '0.'; calc.fresh = false } else if (calc.cur.indexOf('.') < 0) calc.cur += '.' }
    else if (k === 'C') calc = { cur: '0', acc: null, op: null, fresh: true }
    else if (k === 'r') { calc.cur = String(+Math.sqrt(parseFloat(calc.cur)).toPrecision(12)); calc.fresh = true }
    else if (k === '=') { if (calc.op) { apply(); calc.op = null; calc.acc = null } calc.fresh = true }
    else { if (calc.op && !calc.fresh) apply(); calc.acc = calc.cur; calc.op = k; calc.fresh = true }
    show()
  }
  function show() {
    var d = $('#cs'), e = $('#cx2'); if (!d) return
    var sym = { '*': '\u00d7', '/': '\u00f7', '-': '\u2212', '+': '+' }
    var node = document.createElement('div'); node.id = 'cs'; node.textContent = calc.cur
    d.parentNode.replaceChild(node, d)
    if (e) e.textContent = calc.op && calc.acc != null ? calc.acc + ' ' + sym[calc.op] : '\u00a0'
  }

  window.addEventListener('beforeunload', function (ev) { if (test) { ev.preventDefault(); ev.returnValue = '' } })
  history.replaceState({ v: 'login' }, '')
  if (sess()) {
    main.innerHTML = '<p style="text-align:center;padding-top:80px">Loading...</p>'
    syncAll().then(showList, function (e) { if (e && e.auth) { setSess(null); showLogin() } else { useAccount((sess() || {}).uid); showList() } })
  } else showLogin()
})()
