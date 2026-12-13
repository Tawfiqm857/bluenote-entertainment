import { createClient } from '@supabase/supabase-js';
import './style.css';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const configured = Boolean(SUPABASE_URL && SUPABASE_KEY);
const supabase = configured ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

const state = {
  session: null, profile: null, tracks: [], genres: [], likes: new Set(), adminApplications: [], adminTracks: [], adminWithdrawals: [], authReady: false,
  currentTrack: null, audio: new Audio(), signedUrl: null, viewSession: null,
  viewRecorded: false, viewTimer: null, activeTab: 'discover', loading: false,
  artistTotals: [], artistTracks: [], artistWithdrawals: [], monetization: null, applications: [], search: '', selectedGenre: 'all'
};

const app = document.querySelector('#app');
const esc = (value='') => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const initials = value => String(value || 'BN').trim().slice(0,2).toUpperCase();
const fmtTime = seconds => {
  if (!Number.isFinite(seconds)) return '0:00';
  return `${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`;
};
const money = amount => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(amount || 0));
const notify = message => {
  const el = document.querySelector('#toast');
  if (!el) return;
  el.textContent = message; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 3200);
};
const setBusy = (busy, label='Working…') => {
  state.loading = busy;
  const el = document.querySelector('#busy');
  if (el) { el.hidden = !busy; el.textContent = label; }
};
const getError = error => error?.message || 'Something went wrong. Please try again.';
const isArtist = () => ['artist','admin'].includes(state.profile?.account_role) && state.profile?.artist_status === 'approved';
const isAdmin = () => state.profile?.account_role === 'admin';

async function boot() {
  if (!configured) { renderSetup(); return; }
  const { data: { session } } = await supabase.auth.getSession();
  state.session = session;
  await Promise.all([session ? loadProfile() : Promise.resolve(), loadPublicData()]);
  state.authReady = true;
  supabase.auth.onAuthStateChange((event, nextSession) => {
    if (event === 'INITIAL_SESSION') return;
    state.session = nextSession;
    queueMicrotask(async () => {
      try {
        if (nextSession) await loadProfile(); else state.profile = null;
        if (nextSession) await loadLikes(); else state.likes = new Set();
        if (state.activeTab === 'admin' && isAdmin()) await loadAdminDashboard();
        render();
      } catch (error) { console.error('Session refresh failed:', error); notify(getError(error)); }
    });
  });
  render();
}

async function loadLikes() {
  if (!state.session) { state.likes = new Set(); return; }
  const {data,error}=await supabase.from('track_likes').select('track_id').eq('user_id',state.session.user.id);
  if(error) throw error; state.likes=new Set((data||[]).map(x=>x.track_id));
}

async function loadAdminDashboard() {
  if (!isAdmin()) return;
  const [apps,tracks,withdrawals]=await Promise.all([
    supabase.from('artist_applications').select('id,user_id,stage_name,biography,primary_genre,status,submitted_at').eq('status','pending').order('submitted_at',{ascending:false}),
    supabase.from('tracks').select('id,artist_id,title,description,duration_seconds,created_at').eq('status','pending').order('created_at',{ascending:false}),
    supabase.from('withdrawal_requests').select('id,artist_id,amount_usd,note,status,requested_at').eq('status','pending').order('requested_at',{ascending:false})
  ]);
  for (const x of [apps,tracks,withdrawals]) if(x.error) throw x.error;
  state.adminApplications=apps.data||[]; state.adminTracks=tracks.data||[]; state.adminWithdrawals=withdrawals.data||[];
  const ids=[...new Set([...state.adminApplications.map(x=>x.user_id),...state.adminTracks.map(x=>x.artist_id),...state.adminWithdrawals.map(x=>x.artist_id)].filter(Boolean))];
  if(ids.length){const {data,error}=await supabase.from('profiles').select('id,display_name,username').in('id',ids);if(error)throw error;state.adminNames=Object.fromEntries((data||[]).map(x=>[x.id,x.display_name||x.username||'Artist']));}
}

async function reviewApplication(id,decision){
  setBusy(true,'Updating artist application…');
  try{const {error}=await supabase.rpc('review_artist_application',{application_id:id,decision,note:null});if(error)throw error;await loadAdminDashboard();await loadPublicData();render();notify(`Application ${decision}.`);}catch(error){notify(getError(error));}finally{setBusy(false);}
}
async function reviewTrack(id,decision){
  setBusy(true,'Updating track…');
  try{const {error}=await supabase.rpc('review_track',{p_track_id:id,p_decision:decision,p_note:null});if(error)throw error;await loadAdminDashboard();await loadPublicData();render();notify(`Track ${decision}.`);}catch(error){notify(getError(error));}finally{setBusy(false);}
}

function renderSetup() {
  app.innerHTML = `<main class="setup"><div class="brand-mark">BN</div><p class="eyebrow">BLUE NOTE ENTERTAINMENT</p><h1>One small setup step.</h1><p>Add your Supabase project URL and publishable key to <code>.env</code>, then restart the development server.</p><pre>VITE_SUPABASE_URL=…\nVITE_SUPABASE_PUBLISHABLE_KEY=…</pre></main>`;
}

async function loadProfile() {
  if (!state.session) return;
  const { data, error } = await supabase.from('profiles').select('*').eq('id', state.session.user.id).maybeSingle();
  if (error) throw error;
  state.profile = data;
}

async function loadPublicData() {
  const [{data: tracks, error: trackError}, {data: genres}] = await Promise.all([
    supabase.from('tracks').select('id,artist_id,title,description,audio_path,cover_path,duration_seconds,genre_id,status,created_at').eq('status','published').order('published_at',{ascending:false}),
    supabase.from('genres').select('id,name,slug').order('name')
  ]);
  if (trackError) throw trackError;
  state.tracks = tracks || []; state.genres = genres || [];
  const artistIds = [...new Set(state.tracks.map(t => t.artist_id).filter(Boolean))];
  if (artistIds.length) {
    const {data: artists} = await supabase.from('profiles').select('id,display_name,username').in('id', artistIds);
    state.artistNames = Object.fromEntries((artists || []).map(p => [p.id, p.display_name || p.username || 'BlueNote artist']));
  } else state.artistNames = {};
  await loadLikes();
}

async function loadArtistDashboard() {
  if (!state.session || !isArtist()) return;
  const [totals, tracks, withdrawals] = await Promise.all([
    supabase.from('artist_track_view_totals').select('track_id,qualified_views,views_today').eq('artist_id',state.session.user.id),
    supabase.from('tracks').select('id,title,status,duration_seconds,created_at,cover_path,rejection_note').eq('artist_id',state.session.user.id).order('created_at',{ascending:false}),
    supabase.from('withdrawal_requests').select('id,amount_usd,note,status,requested_at,admin_note').eq('artist_id',state.session.user.id).order('requested_at',{ascending:false})
  ]);
  if (totals.error) throw totals.error;
  if (tracks.error) throw tracks.error;
  if (withdrawals.error) throw withdrawals.error;
  state.artistTotals = totals.data || [];
  state.artistTracks = tracks.data || [];
  state.artistWithdrawals = withdrawals.data || [];
  state.monetization = null;
}

async function getTrackUrl(track) {
  const {data,error} = await supabase.storage.from('track-audio').createSignedUrl(track.audio_path,3600);
  if (error) throw error;
  return data.signedUrl;
}

async function playTrack(track) {
  // Published tracks are streamable by visitors; authentication is only needed for personal features.
  try {
    stopViewTimer();
    const url = await getTrackUrl(track);
    state.currentTrack = track;
    state.signedUrl = url;
    state.viewSession = crypto.randomUUID();
    state.viewRecorded = false;
    state.audio.pause(); state.audio.src = url;
    await state.audio.play();
    renderPlayer();
    notify(`Now playing ${track.title}`);
  } catch (error) { notify(getError(error)); }
}

function stopViewTimer() {
  if (state.viewTimer) clearTimeout(state.viewTimer);
  state.viewTimer = null;
}
async function maybeRecordView() {
  if (state.viewRecorded || !state.currentTrack || !state.session || state.currentTrack.artist_id === state.session.user.id) return;
  const duration = Number(state.currentTrack.duration_seconds || state.audio.duration || 60);
  const threshold = Math.max(10, Math.min(30, Math.ceil(duration * 0.5)));
  const played = Math.floor(state.audio.currentTime || 0);
  if (played < threshold) return;
  const {data,error} = await supabase.rpc('record_track_view', {
    p_track_id: state.currentTrack.id,
    p_playback_session_id: state.viewSession,
    p_played_seconds: played
  });
  if (error) { console.error('View recording failed:',error); return; }
  state.viewRecorded = Boolean(data);
  if (state.viewRecorded) console.info('Qualified view recorded.');
}
function scheduleViewCheck() {
  stopViewTimer();
  if (!state.currentTrack || state.viewRecorded) return;
  const duration = Number(state.currentTrack.duration_seconds || state.audio.duration || 60);
  const threshold = Math.max(10, Math.min(30, Math.ceil(duration * 0.5)));
  const remaining = Math.max(0, threshold - Math.floor(state.audio.currentTime || 0));
  state.viewTimer = setTimeout(maybeRecordView, Math.max(0.5,remaining) * 1000);
}

state.audio.addEventListener('playing',scheduleViewCheck);
state.audio.addEventListener('timeupdate',() => {
  if (!state.viewRecorded && state.currentTrack && !state.audio.paused) {
    const duration = Number(state.currentTrack.duration_seconds || state.audio.duration || 60);
    const threshold = Math.max(10, Math.min(30, Math.ceil(duration * 0.5)));
    if (state.audio.currentTime >= threshold) maybeRecordView();
  }
  renderPlayerProgress();
});
state.audio.addEventListener('pause',stopViewTimer);
state.audio.addEventListener('ended',() => { stopViewTimer(); renderPlayer(); });
state.audio.addEventListener('error',() => notify('This audio file could not be played.'));

async function toggleLike(trackId) {
  if (!state.session) { openAuth('signin'); return; }
  if (state.likes.has(trackId)) {
    const {error} = await supabase.from('track_likes').delete().eq('track_id',trackId).eq('user_id',state.session.user.id);
    if (error) return notify(getError(error));
    state.likes.delete(trackId);
  } else {
    const {error} = await supabase.from('track_likes').insert({track_id:trackId,user_id:state.session.user.id});
    if (error) return notify(getError(error));
    state.likes.add(trackId);
  }
  render();
}

async function signIn(form) {
  const fd = new FormData(form);
  const identifier=String(fd.get('identifier')||'').trim();
  const password=String(fd.get('password')||'');
  if(!identifier||!password) return notify('Enter your email or username and password.');
  setBusy(true,'Signing you in securely…');
  try {
    let result;
    if(identifier.includes('@')) result=await supabase.auth.signInWithPassword({email:identifier.toLowerCase(),password});
    else {
      const {data,error}=await supabase.functions.invoke('username-login',{body:{username:identifier.toLowerCase(),password}});
      if(error) throw error;
      if(!data?.access_token||!data?.refresh_token) throw new Error('Invalid username or password.');
      result=await supabase.auth.setSession({access_token:data.access_token,refresh_token:data.refresh_token});
    }
    if(result.error) throw result.error;
    closeModal(); notify('Welcome back.');
  } catch(error) { notify(getError(error)); }
  finally { setBusy(false); }
}
async function signUp(form) {
  const fd = new FormData(form);
  setBusy(true,'Creating your account…');
  const {error} = await supabase.auth.signUp({
    email:fd.get('email'), password:fd.get('password'),
    options:{data:{display_name:fd.get('display_name')}}
  });
  setBusy(false);
  if (error) return notify(getError(error));
  closeModal(); notify('Account created. Check your email if confirmation is required.');
}
async function signOut() {
  await supabase.auth.signOut(); state.audio.pause(); state.audio.src=''; state.currentTrack=null;
  state.session=null; state.profile=null; state.activeTab='discover'; render();
}

function openAuth(mode='signin') {
  const signup = mode === 'signup';
  showModal(`<div class="modal-head"><div><p class="eyebrow">YOUR MUSIC SPACE</p><h2>${signup?'Create an account':'Welcome back'}</h2></div><button class="icon-btn" data-close>×</button></div>
    <form id="auth-form" class="form-stack">
      ${signup?'<label>Your name<input name="display_name" required maxlength="70" placeholder="Display name"></label>':''}
      <label>${signup?'Email address':'Email or username'}<input name="${signup?'email':'identifier'}" type="${signup?'email':'text'}" required autocomplete="${signup?'email':'username'}" placeholder="${signup?'you@example.com':'you@example.com or username'}"></label>
      <label>Password<input name="password" type="password" required minlength="8" autocomplete="${signup?'new-password':'current-password'}" placeholder="At least 8 characters"></label>
      <button class="btn primary wide" type="submit">${signup?'Create account':'Sign in'}</button>
    </form><p class="form-switch">${signup?'Already have an account?':'New to BlueNote?'} <button class="text-btn" id="switch-auth">${signup?'Sign in':'Create account'}</button></p>`);
  document.querySelector('#auth-form').addEventListener('submit',e=>{e.preventDefault();signup?signUp(e.currentTarget):signIn(e.currentTarget)});
  document.querySelector('#switch-auth').addEventListener('click',()=>openAuth(signup?'signin':'signup'));
}

function showModal(html) {
  const host=document.querySelector('#modal-root'); host.innerHTML=`<div class="modal-backdrop" data-backdrop><section class="modal">${html}</section></div>`;
  host.querySelector('[data-close]')?.addEventListener('click',closeModal);
  host.querySelector('[data-backdrop]')?.addEventListener('click',e=>{if(e.target===e.currentTarget)closeModal()});
}
function closeModal(){document.querySelector('#modal-root').innerHTML='';}

function render() {
  const user=state.profile;
  app.innerHTML=`
    <div class="app-shell">
      <header class="topbar"><a class="brand" href="#" data-tab="discover"><img class="brand-logo" src="/bluenote-logo.png" alt="BlueNote Entertainment"><span>BlueNote<span class="brand-light">.</span></span></a>
        <nav class="main-nav"><button data-tab="discover" class="${state.activeTab==='discover'?'active':''}">Discover</button>${state.session?`<button data-tab="library" class="${state.activeTab==='library'?'active':''}">Your library</button>`:''}${isArtist()?`<button data-tab="artist" class="${state.activeTab==='artist'?'active':''}">Dashboard</button>`:''}${isAdmin()?`<button data-tab="admin" class="${state.activeTab==='admin'?'active':''}">Admin</button>`:''}</nav>
        <div class="top-actions">${user?`<span class="user-chip">${esc(user.display_name||user.username||'Listener')}</span><button class="btn subtle" id="signout">Sign out</button>`:`<button class="btn subtle" id="signin">Sign in</button><button class="btn primary" id="signup">Join free</button>`}</div>
      </header>
      <main class="main-content">${state.activeTab==='admin'&&isAdmin()?renderAdmin():state.activeTab==='artist'?renderArtist():state.activeTab==='library'?renderLibrary():renderDiscover()}</main>
      <footer class="footer"><span>© ${new Date().getFullYear()} BlueNote Entertainment</span><span>Music moves us.</span></footer>
      <div class="player-wrap" id="player-wrap">${renderPlayerMarkup()}</div>
      <div id="busy" class="busy" hidden></div><div id="toast" class="toast"></div><div id="modal-root"></div>
    </div>`;
  document.querySelectorAll('[data-tab]').forEach(el=>el.addEventListener('click',async e=>{e.preventDefault();state.activeTab=el.dataset.tab;try{if(state.activeTab==='artist')await loadArtistDashboard();if(state.activeTab==='admin'&&isAdmin())await loadAdminDashboard();}catch(error){notify(getError(error));}render()}));
  document.querySelector('#signin')?.addEventListener('click',()=>openAuth('signin'));
  document.querySelector('#signup')?.addEventListener('click',()=>openAuth('signup'));
  document.querySelector('#hero-join')?.addEventListener('click',()=>openAuth('signup'));
  document.querySelector('#signout')?.addEventListener('click',signOut);
  document.querySelectorAll('[data-play]').forEach(el=>el.addEventListener('click',()=>playTrack(state.tracks.find(t=>t.id===el.dataset.play))));
  document.querySelectorAll('[data-like]').forEach(el=>el.addEventListener('click',()=>toggleLike(el.dataset.like)));
  document.querySelector('#artist-apply')?.addEventListener('click',openArtistApplication);
  document.querySelector('#artist-upload')?.addEventListener('submit',uploadTrack);
  document.querySelector('#artist-profile-form')?.addEventListener('submit',updateArtistProfile);
  document.querySelector('#artist-avatar')?.addEventListener('change',uploadArtistAvatar);
  document.querySelector('#withdrawal-form')?.addEventListener('submit',submitWithdrawalRequest);
  document.querySelector('#password-form')?.addEventListener('submit',changePassword);
  document.querySelector('#track-search')?.addEventListener('input',e=>{state.search=e.target.value;renderTrackGrid()});
  document.querySelector('#genre-filter')?.addEventListener('change',e=>{state.selectedGenre=e.target.value;renderTrackGrid()});
  document.querySelector('#player-toggle')?.addEventListener('click',togglePlayback);
  document.querySelector('#player-close')?.addEventListener('click',()=>{state.audio.pause();state.audio.src='';state.currentTrack=null;renderPlayer()});
  document.querySelector('#player-seek')?.addEventListener('input',e=>{if(Number.isFinite(state.audio.duration))state.audio.currentTime=Number(e.target.value)});
  document.querySelector('#artist-refresh')?.addEventListener('click',async()=>{await loadArtistDashboard();render()});
  document.querySelector('#admin-refresh')?.addEventListener('click',async()=>{try{await loadAdminDashboard();render();}catch(error){notify(getError(error));}});
  document.querySelector('#artist-app-form')?.addEventListener('submit',submitArtistApplication);
  document.querySelectorAll('[data-review-app]').forEach(el=>el.addEventListener('click',()=>reviewApplication(el.dataset.reviewApp,el.dataset.decision)));
  document.querySelectorAll('[data-review-track]').forEach(el=>el.addEventListener('click',()=>reviewTrack(el.dataset.reviewTrack,el.dataset.decision)));
  document.querySelectorAll('[data-tab]').forEach(el=>{});
  renderPlayer();
}

function renderDiscover() {
  return `<section class="hero"><div class="hero-copy"><p class="eyebrow">FIND YOUR NEXT FAVOURITE</p><h1>Good music.<br><span>No boundaries.</span></h1><p>Discover fresh sounds, follow the artists you love and keep the music moving.</p><div class="hero-actions"><a class="btn primary" href="#music">Explore music <span>↘</span></a>${state.session?'': '<button class="btn ghost" id="hero-join">Create free account</button>'}</div></div><div class="hero-art"><div class="vinyl"><div class="vinyl-label">BN</div></div><div class="hero-note">NOW PLAYING<br><b>YOUR NEXT OBSESSION</b></div></div></section>
    <section id="music" class="section"><div class="section-head"><div><p class="eyebrow">THE SOUND OF RIGHT NOW</p><h2>Explore tracks</h2></div><span class="muted">${state.tracks.length} published ${state.tracks.length===1?'track':'tracks'}</span></div>
    <div class="filters"><input id="track-search" type="search" placeholder="Search tracks or artists…" value="${esc(state.search)}"><select id="genre-filter"><option value="all">All genres</option>${state.genres.map(g=>`<option value="${g.id}" ${state.selectedGenre===g.id?'selected':''}>${esc(g.name)}</option>`).join('')}</select></div><div id="track-grid">${trackGridHtml()}</div></section>
    <section class="artist-cta"><div><p class="eyebrow">MADE SOMETHING GOOD?</p><h2>Your sound deserves a stage.</h2><p>Apply to become a BlueNote artist and share your music with listeners.</p></div><button class="btn light" id="artist-apply">${state.profile?.artist_status==='pending'?'Application pending':'Become an artist'} ↗</button></section>`;
}
function trackGridHtml() {
  const filtered=state.tracks.filter(t=>(!state.search || t.title.toLowerCase().includes(state.search.toLowerCase()))&&(state.selectedGenre==='all'||t.genre_id===state.selectedGenre));
  if (!filtered.length) return `<div class="empty-state"><div class="empty-icon">♫</div><h3>${state.tracks.length?'No matching tracks':'The stage is warming up.'}</h3><p>${state.tracks.length?'Try another search or genre.':'No published tracks yet. New music will appear here when artists release it.'}</p></div>`;
  return `<div class="track-grid">${filtered.map(trackCard).join('')}</div>`;
}
function renderTrackGrid(){const grid=document.querySelector('#track-grid');if(grid)grid.innerHTML=trackGridHtml();document.querySelectorAll('[data-play]').forEach(el=>el.addEventListener('click',()=>playTrack(state.tracks.find(t=>t.id===el.dataset.play))));document.querySelectorAll('[data-like]').forEach(el=>el.addEventListener('click',()=>toggleLike(el.dataset.like)));}
function trackCard(t) {
  const liked=state.likes.has(t.id), cover=t.cover_path?supabase.storage.from('track-covers').getPublicUrl(t.cover_path).data.publicUrl:'';
  const genre=state.genres.find(g=>g.id===t.genre_id)?.name||'New release';
  return `<article class="track-card"><div class="cover ${cover?'has-cover':''}" ${cover?`style="background-image:url('${esc(cover)}')"`:''}><span class="cover-stamp">BN</span><button class="play-float" data-play="${t.id}" aria-label="Play ${esc(t.title)}">▶</button></div><div class="track-meta"><div><p class="track-genre">${esc(genre)}</p><h3>${esc(t.title)}</h3><p class="track-by">${esc(state.artistNames[t.artist_id] || 'BlueNote artist')}</p></div><button class="like-btn ${liked?'liked':''}" data-like="${t.id}" aria-label="Like track">${liked?'♥':'♡'}</button></div><span class="track-duration">${fmtTime(t.duration_seconds)}</span></article>`;
}
function renderLibrary() {
  const liked=state.tracks.filter(t=>state.likes.has(t.id));
  return `<section class="page-heading"><p class="eyebrow">YOUR PERSONAL COLLECTION</p><h1>Your library</h1><p>Tracks you have saved along the way.</p></section>${liked.length?`<div class="track-grid">${liked.map(trackCard).join('')}</div>`:`<div class="empty-state"><div class="empty-icon">♡</div><h3>Your library starts here.</h3><p>Tap the heart on any track to save it here.</p><button class="btn primary" data-tab="discover">Explore music</button></div>`}`;
}

function renderAdmin() {
  const apps=state.adminApplications||[], tracks=state.adminTracks||[], withdrawals=state.adminWithdrawals||[];
  const who=id=>esc(state.adminNames?.[id]||'BlueNote artist');
  // Clearly labelled presentation fixtures. These are never inserted into Supabase.
  const demo = {
    members: 1248, artists: 86, published: 324, plays: 48290, revenue: 18420,
    activity: [
      ['Artist application received','Maya Rivers','8 min ago','pending'],
      ['New single submitted','Midnight Drive · Kairo','24 min ago','pending'],
      ['Artist profile approved','Alan Wicker','1 hr ago','approved'],
      ['Withdrawal request received','Jordan Lee · $145.00','2 hrs ago','pending']
    ],
    topArtists: [['Alan Wicker', '18,420 plays', '$2,674'], ['Maya Rivers','12,860 plays','$1,940'], ['Kairo','9,740 plays','$1,220'], ['Nia Sol','8,310 plays','$980']],
    tracks: [['Midnight Drive','Kairo','Afrobeats','Pending'],['Golden Hour','Nia Sol','R&B','Published'],['No Pressure','Alan Wicker','Pop','Published'],['City Lights','Maya Rivers','Afrobeats','Pending']]
  };
  return `<section class="dashboard-heading"><div><p class="eyebrow">BLUENOTE CONTROL ROOM</p><h1>Admin dashboard</h1><p>Platform overview, artist management and release operations.</p></div><button class="btn subtle" id="admin-refresh">↻ Refresh live queues</button></section>
  <div class="demo-notice"><span class="demo-pulse"></span><div><b>Dashboard preview data</b><small>Sample figures and activity below are mock data for layout preview only. Live review queues remain connected to your database.</small></div><span class="demo-tag">DEMO DATA</span></div>
  <section class="stats-grid admin-overview"><article class="stat-card"><span>Total members</span><strong>${demo.members.toLocaleString()}</strong><small>Sample platform figure</small></article><article class="stat-card"><span>Approved artists</span><strong>${demo.artists}</strong><small>Sample platform figure</small></article><article class="stat-card"><span>Published tracks</span><strong>${demo.published}</strong><small>Sample catalogue figure</small></article><article class="stat-card"><span>Track plays</span><strong>${demo.plays.toLocaleString()}</strong><small>Sample listening activity</small></article><article class="stat-card"><span>Platform revenue</span><strong>${money(demo.revenue)}</strong><small>Illustrative, not actual earnings</small></article><article class="stat-card"><span>Live pending items</span><strong>${apps.length+tracks.length+withdrawals.length}</strong><small>Actual pending database records</small></article></section>
  <div class="admin-columns">
    <section class="dashboard-section"><div class="section-head"><div><p class="eyebrow">PLATFORM PULSE</p><h2>Recent activity</h2></div><span class="demo-tag">SAMPLE</span></div>${demo.activity.map(a=>`<article class="activity-row"><span class="activity-dot ${a[3]}"></span><div><b>${esc(a[0])}</b><small>${esc(a[1])}</small></div><time>${esc(a[2])}</time></article>`).join('')}</section>
    <section class="dashboard-section"><div class="section-head"><div><p class="eyebrow">ARTIST PERFORMANCE</p><h2>Top artists</h2></div><span class="demo-tag">SAMPLE</span></div>${demo.topArtists.map((a,i)=>`<article class="top-artist-row"><span class="rank">0${i+1}</span><div><b>${esc(a[0])}</b><small>${esc(a[1])}</small></div><strong>${esc(a[2])}</strong></article>`).join('')}</section>
  </div>
  <section class="dashboard-section"><div class="section-head"><div><p class="eyebrow">ARTIST PRICING & FEATURED RECORDS</p><h2>Artist account details</h2><p class="muted">Mock dashboard entry for the requested artist price.</p></div><span class="demo-tag">SAMPLE</span></div><article class="price-feature"><div class="artist-avatar-demo">AW</div><div class="price-artist-copy"><b>Alan Wicker</b><small>@alanwickersings · Artist · Approved</small><small>Membership ID: BN-2026-4785</small></div><div class="price-amount"><small>Listed price</small><strong>${money(2674)}</strong></div></article></section>
  <section class="dashboard-section"><div class="section-head"><div><p class="eyebrow">CATALOGUE SNAPSHOT</p><h2>Recent track records</h2></div><span class="demo-tag">SAMPLE</span></div><div class="table-scroll"><table class="admin-table"><thead><tr><th>Track</th><th>Artist</th><th>Genre</th><th>Status</th></tr></thead><tbody>${demo.tracks.map(t=>`<tr><td><b>${esc(t[0])}</b></td><td>${esc(t[1])}</td><td>${esc(t[2])}</td><td><span class="status ${t[3].toLowerCase()}">${esc(t[3])}</span></td></tr>`).join('')}</tbody></table></div></section>
  <section class="stats-grid live-queue-stats"><article class="stat-card"><span>Live pending artists</span><strong>${apps.length}</strong></article><article class="stat-card"><span>Live tracks awaiting review</span><strong>${tracks.length}</strong></article><article class="stat-card"><span>Live withdrawal requests</span><strong>${withdrawals.length}</strong></article></section>
  <section class="dashboard-section"><div class="section-head"><div><p class="eyebrow">CREATOR ONBOARDING · LIVE DATA</p><h2>Artist applications</h2></div></div>${apps.length?apps.map(a=>`<article class="admin-row"><div><b>${esc(a.stage_name)}</b><small>${who(a.user_id)} · ${esc(a.primary_genre||'Genre not specified')}</small><p>${esc(a.biography||'')}</p></div><div class="admin-actions"><button class="btn primary" data-review-app="${a.id}" data-decision="approved">Approve</button><button class="btn subtle" data-review-app="${a.id}" data-decision="rejected">Decline</button></div></article>`).join(''):'<p class="empty-inline">No pending artist applications.</p>'}</section>
  <section class="dashboard-section"><div class="section-head"><div><p class="eyebrow">RELEASE MODERATION · LIVE DATA</p><h2>Tracks awaiting approval</h2></div></div>${tracks.length?tracks.map(t=>`<article class="admin-row"><div><b>${esc(t.title)}</b><small>${who(t.artist_id)} · ${fmtTime(t.duration_seconds)}</small><p>${esc(t.description||'No description supplied.')}</p></div><div class="admin-actions"><button class="btn primary" data-review-track="${t.id}" data-decision="approved">Publish</button><button class="btn subtle" data-review-track="${t.id}" data-decision="rejected">Reject</button></div></article>`).join(''):'<p class="empty-inline">No tracks waiting for review.</p>'}</section>
  <section class="dashboard-section"><div class="section-head"><div><p class="eyebrow">PAYOUT QUEUE · LIVE DATA</p><h2>Withdrawal requests</h2><p class="muted">Payout transfers remain disabled. These requests are view-only.</p></div></div>${withdrawals.length?withdrawals.map(w=>`<article class="admin-row"><div><b>${money(w.amount_usd)}</b><small>${who(w.artist_id)} · ${new Date(w.requested_at).toLocaleString()}</small><p>${esc(w.note||'No note supplied.')}</p></div><span class="status pending">Pending</span></article>`).join(''):'<p class="empty-inline">No pending withdrawal requests.</p>'}</section>`;
}

function renderArtist() {
  if (!isArtist()) return `<section class="page-heading"><p class="eyebrow">ARTIST DASHBOARD</p><h1>Access pending.</h1><p>Your artist account must be approved before you can access the dashboard.</p></section>`;
  const total=state.artistTotals.reduce((sum,x)=>sum+Number(x.qualified_views||0),0);
  const today=state.artistTotals.reduce((sum,x)=>sum+Number(x.views_today||0),0);
  const rate=state.monetization?.usd_per_1000_qualified_views;
  const estimated=rate===null||rate===undefined?null:(total*Number(rate)/1000);
  const profile=state.profile||{};
  const avatar=profile.avatar_url||'';
  return `<section class="dashboard-heading"><div><p class="eyebrow">YOUR ARTIST SPACE</p><h1>Welcome, ${esc(profile.display_name||profile.username||'Artist')}.</h1><p>Manage your artist identity, releases and account.</p></div><button class="btn subtle" id="artist-refresh">↻ Refresh</button></section>
    <section class="dashboard-section profile-panel"><div class="section-head"><div><p class="eyebrow">YOUR IDENTITY</p><h2>Artist profile</h2><p class="muted">Keep your public artist details up to date.</p></div></div>
      <div class="profile-editor"><div class="avatar-editor"><div class="avatar-preview">${avatar?'<img src="'+esc(avatar)+'" alt="Artist profile picture">':'<span>'+esc(initials(profile.display_name||profile.username||'Artist'))+'</span>'}</div><label class="btn subtle avatar-pick" for="artist-avatar">Change photo</label><input id="artist-avatar" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden><small>JPG, PNG, WebP or GIF. Max 5 MB.</small></div>
      <form id="artist-profile-form" class="profile-form"><label>Artist / display name<input name="display_name" required maxlength="70" value="${esc(profile.display_name||'')}"></label><label>Username<input name="username" required maxlength="30" pattern="[A-Za-z0-9_]{3,30}" value="${esc(profile.username||'')}" placeholder="yourartistname"><small>3 to 30 characters. Letters, numbers and underscores.</small></label><label class="full-field">Biography<textarea name="bio" rows="4" maxlength="2000" placeholder="Tell listeners about your sound, story and influences...">${esc(profile.bio||'')}</textarea></label><button class="btn primary" type="submit">Save profile changes</button></form></div>
    </section>
    <div class="metric-grid"><article class="metric"><span>Qualified views</span><strong>${total.toLocaleString('en-US')}</strong><small>Across your published tracks</small></article><article class="metric"><span>Views today</span><strong>${today.toLocaleString('en-US')}</strong><small>UTC day reporting</small></article><article class="metric"><span>Estimated earnings</span><strong>${estimated===null?'Not set':money(estimated)}</strong><small>${rate===null||rate===undefined?'Platform rate has not been configured':'Estimate only. Not a payable balance.'}</small></article></div>
    <section class="dashboard-section"><div class="section-head"><div><p class="eyebrow">YOUR CATALOGUE</p><h2>My music</h2></div><span class="muted">${state.artistTracks.length} tracks</span></div>
      ${state.artistTracks.length?`<div class="release-list">${state.artistTracks.map(t=>{const stats=state.artistTotals.find(x=>x.track_id===t.id);return `<div class="release-row"><div class="release-art">♫</div><div class="release-info"><b>${esc(t.title)}</b><span>${fmtTime(t.duration_seconds)} · ${Number(stats?.qualified_views||0).toLocaleString('en-US')} qualified views</span></div><span class="status ${t.status}">${esc(t.status)}</span>${t.rejection_note?`<small class="reject-note">${esc(t.rejection_note)}</small>`:''}</div>`}).join('')}</div>`:'<div class="empty-inline">You have not uploaded any tracks yet. Your releases will appear here.</div>'}</section>
    <section class="dashboard-section upload-panel"><div class="section-head"><div><p class="eyebrow">NEW RELEASE</p><h2>Upload music</h2><p class="muted">Audio is stored privately. New submissions require admin approval before appearing publicly.</p></div></div>
      <form id="artist-upload" class="upload-form"><label>Track title<input name="title" required maxlength="120" placeholder="Give your track a title"></label><label>Genre<select name="genre_id"><option value="">Choose a genre</option>${state.genres.map(g=>`<option value="${g.id}">${esc(g.name)}</option>`).join('')}</select></label><label>Description<textarea name="description" rows="3" maxlength="1000" placeholder="A little about this release"></textarea></label><div class="file-row"><label class="file-label">Audio file<input name="audio" type="file" accept="audio/*" required></label><label class="file-label">Cover artwork<input name="cover" type="file" accept="image/*"></label></div><button class="btn primary" type="submit">Submit track for review ↗</button></form></section>
    <section class="dashboard-section withdrawal-panel"><div class="section-head"><div><p class="eyebrow">ARTIST PAYOUTS</p><h2>Withdrawal requests</h2><p class="muted">Requests are recorded for admin review. Transfers are not enabled yet.</p></div></div>
      <form id="withdrawal-form" class="withdrawal-form"><label>Requested amount (USD)<input name="amount_usd" type="number" min="1" max="1000000" step="0.01" required placeholder="e.g. 25.00"></label><label>Note (optional)<textarea name="note" rows="2" maxlength="1000" placeholder="Add a note for the admin team"></textarea></label><button class="btn primary" type="submit">Submit withdrawal request</button></form>
      <div class="withdrawal-list">${state.artistWithdrawals.length?state.artistWithdrawals.map(w=>`<div class="withdrawal-row"><div><b>${money(w.amount_usd)}</b><small>${new Date(w.requested_at).toLocaleDateString()}</small>${w.note?`<small>${esc(w.note)}</small>`:''}</div><span class="status ${esc(w.status)}">${esc(w.status)}</span>${w.admin_note?`<p class="admin-note">${esc(w.admin_note)}</p>`:''}</div>`).join(''):'<p class="empty-inline">No withdrawal requests yet.</p>'}</div>
    </section>
    <section class="dashboard-section security-panel"><div class="section-head"><div><p class="eyebrow">ACCOUNT SECURITY</p><h2>Change password</h2><p class="muted">Choose a new password for your BlueNote account.</p></div></div><form id="password-form" class="password-form"><label>New password<input name="password" type="password" minlength="8" autocomplete="new-password" required placeholder="At least 8 characters"></label><label>Confirm new password<input name="confirm_password" type="password" minlength="8" autocomplete="new-password" required placeholder="Enter it again"></label><button class="btn subtle" type="submit">Update password</button></form></section>
    <p class="dashboard-footnote">Payout transfers are currently disabled. Withdrawal requests are stored for review only and do not guarantee payment. Earnings are estimates only until the platform rate and payout process are configured.</p>`;
}

async function updateArtistProfile(event) {
  event.preventDefault();
  if(!isArtist()) return notify('Artist access is required.');
  const fd=new FormData(event.currentTarget);
  const username=String(fd.get('username')||'').trim().toLowerCase();
  const display_name=String(fd.get('display_name')||'').trim();
  const bio=String(fd.get('bio')||'').trim();
  if(!/^[a-z0-9_]{3,30}$/.test(username)) return notify('Username must be 3 to 30 letters, numbers or underscores.');
  setBusy(true,'Saving your artist profile…');
  try {
    const {error}=await supabase.from('profiles').update({display_name,username,bio,updated_at:new Date().toISOString()}).eq('id',state.session.user.id);
    if(error) throw error;
    await loadProfile(); render(); notify('Your artist profile has been updated.');
  } catch(error) { notify(error.code==='23505'?'That username is already taken.':getError(error)); }
  finally { setBusy(false); }
}

async function uploadArtistAvatar(event) {
  const file=event.currentTarget.files?.[0];
  if(!file) return;
  if(file.size>5*1024*1024) {event.currentTarget.value='';return notify('Profile pictures must be 5 MB or smaller.');}
  if(!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type)) {event.currentTarget.value='';return notify('Choose a JPG, PNG, WebP or GIF image.');}
  setBusy(true,'Uploading profile picture…');
  try {
    const ext=({ 'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif' })[file.type];
    const path=`${state.session.user.id}/${crypto.randomUUID()}.${ext}`;
    const {error:uploadError}=await supabase.storage.from('avatars').upload(path,file,{contentType:file.type,upsert:false});
    if(uploadError) throw uploadError;
    const {data}=supabase.storage.from('avatars').getPublicUrl(path);
    const {error:updateError}=await supabase.from('profiles').update({avatar_url:data.publicUrl,updated_at:new Date().toISOString()}).eq('id',state.session.user.id);
    if(updateError) throw updateError;
    await loadProfile(); await loadArtistDashboard(); render(); notify('Profile picture updated.');
  } catch(error) {notify(getError(error));}
  finally {setBusy(false);}
}

async function submitWithdrawalRequest(event) {
  event.preventDefault();
  if(!isArtist()) return notify('Artist access is required.');
  const fd=new FormData(event.currentTarget), amount=Number(fd.get('amount_usd'));
  if(!Number.isFinite(amount)||amount<=0) return notify('Enter a valid amount greater than zero.');
  setBusy(true,'Submitting withdrawal request…');
  try {
    const {error}=await supabase.from('withdrawal_requests').insert({artist_id:state.session.user.id,amount_usd:amount,note:String(fd.get('note')||'').trim(),status:'pending'});
    if(error) throw error;
    await loadArtistDashboard(); render(); notify('Your request has been submitted for admin review.');
  } catch(error) {notify(getError(error));}
  finally {setBusy(false);}
}

async function changePassword(event) {
  event.preventDefault();
  const form=event.currentTarget, fd=new FormData(form), password=String(fd.get('password')||''), confirm=String(fd.get('confirm_password')||'');
  if(password.length<8) return notify('Use at least 8 characters for your password.');
  if(password!==confirm) return notify('The passwords do not match.');
  setBusy(true,'Updating your password…');
  try {
    const {error}=await supabase.auth.updateUser({password});
    if(error) throw error;
    form.reset(); notify('Password updated successfully.');
  } catch(error) {notify(getError(error));}
  finally {setBusy(false);}
}
async function uploadTrack(event) {
  event.preventDefault();
  if (!isArtist()) return notify('Your artist account is not approved.');
  const form=event.currentTarget, fd=new FormData(form), audio=fd.get('audio'), cover=fd.get('cover');
  if (!audio || !audio.size) return notify('Choose an audio file first.');
  if (audio.size>50*1024*1024) return notify('Audio files must be 50 MB or smaller.');
  if (cover?.size>5*1024*1024) return notify('Cover artwork must be 5 MB or smaller.');
  setBusy(true,'Uploading your release…');
  try {
    const userId=state.session.user.id, ext=(audio.name.split('.').pop()||'mp3').toLowerCase().replace(/[^a-z0-9]/g,'');
    const audioPath=`${userId}/${crypto.randomUUID()}.${ext}`;
    const {error:audioError}=await supabase.storage.from('track-audio').upload(audioPath,audio,{contentType:audio.type||'audio/mpeg',upsert:false});
    if(audioError) throw audioError;
    let coverPath=null;
    if(cover?.size) {
      const cext=(cover.name.split('.').pop()||'jpg').toLowerCase().replace(/[^a-z0-9]/g,'');
      coverPath=`${userId}/${crypto.randomUUID()}.${cext}`;
      const {error:coverError}=await supabase.storage.from('track-covers').upload(coverPath,cover,{contentType:cover.type||'image/jpeg',upsert:false});
      if(coverError) throw coverError;
    }
    const audioEl=new Audio(); audioEl.src=URL.createObjectURL(audio);
    const duration=await new Promise(resolve=>{audioEl.addEventListener('loadedmetadata',()=>resolve(Number.isFinite(audioEl.duration)?Math.round(audioEl.duration):null),{once:true});audioEl.addEventListener('error',()=>resolve(null),{once:true});setTimeout(()=>resolve(null),5000)});
    const {error}=await supabase.from('tracks').insert({artist_id:userId,title:fd.get('title'),description:fd.get('description')||'',audio_path:audioPath,cover_path:coverPath,duration_seconds:duration,genre_id:fd.get('genre_id')||null,status:'pending'});
    if(error) throw error;
    form.reset(); await loadArtistDashboard(); render(); notify('Track submitted. It will appear after admin approval.');
  } catch(error) { notify(getError(error)); }
  finally { setBusy(false); }
}

function openArtistApplication() {
  if (!state.session) {openAuth('signup');return;}
  if (isArtist()) {state.activeTab='artist';loadArtistDashboard().then(render);return;}
  if (state.profile?.artist_status==='pending') {notify('Your artist application is awaiting review.');return;}
  showModal(`<div class="modal-head"><div><p class="eyebrow">JOIN THE ARTIST COMMUNITY</p><h2>Apply as an artist</h2></div><button class="icon-btn" data-close>×</button></div><form id="artist-app-form" class="form-stack"><label>Artist / stage name<input name="stage_name" required maxlength="100" placeholder="How listeners know you"></label><label>Short biography<textarea name="biography" rows="4" required maxlength="2000" placeholder="Tell us about your music"></textarea></label><label>Primary genre<select name="primary_genre"><option value="">Choose a genre</option>${state.genres.map(g=>`<option>${esc(g.name)}</option>`).join('')}</select></label><label>Social link (optional)<input name="social" type="url" placeholder="https://…"></label><button class="btn primary wide">Submit application</button></form>`);
  document.querySelector('#artist-app-form').addEventListener('submit',submitArtistApplication);
}
async function submitArtistApplication(event) {
  event.preventDefault(); const fd=new FormData(event.currentTarget);
  setBusy(true,'Submitting your application…');
  const links=fd.get('social')?{primary:fd.get('social')}:{};
  const {error}=await supabase.rpc('submit_artist_application',{stage_name:fd.get('stage_name'),biography:fd.get('biography'),primary_genre:fd.get('primary_genre')||null,social_links:links});
  setBusy(false);
  if(error) return notify(getError(error));
  closeModal(); await loadProfile(); render(); notify('Application submitted for review.');
}

function renderPlayerMarkup() {
  if (!state.currentTrack) return '';
  const t=state.currentTrack, playing=!state.audio.paused;
  return `<div class="player"><div class="player-track"><div class="mini-cover">♫</div><div><b>${esc(t.title)}</b><span>${esc(state.artistNames[t.artist_id] || 'BlueNote artist')}</span></div></div><div class="player-controls"><button class="player-button" id="player-toggle">${playing?'Ⅱ':'▶'}</button><div class="seek-wrap"><span id="player-current">${fmtTime(state.audio.currentTime)}</span><input id="player-seek" type="range" min="0" max="${Number.isFinite(state.audio.duration)?state.audio.duration:100}" value="${state.audio.currentTime||0}"><span id="player-duration">${fmtTime(state.audio.duration||t.duration_seconds)}</span></div></div><button class="player-close" id="player-close">×</button></div>`;
}
function renderPlayer(){const el=document.querySelector('#player-wrap');if(el)el.innerHTML=renderPlayerMarkup();renderPlayerProgress();}
function renderPlayerProgress(){
  const seek=document.querySelector('#player-seek');if(seek&&!seek.matches(':active')){seek.max=Number.isFinite(state.audio.duration)?state.audio.duration:100;seek.value=state.audio.currentTime||0;}
  const current=document.querySelector('#player-current');if(current)current.textContent=fmtTime(state.audio.currentTime);
  const duration=document.querySelector('#player-duration');if(duration)duration.textContent=fmtTime(state.audio.duration||state.currentTrack?.duration_seconds);
}
function togglePlayback(){if(!state.currentTrack)return;if(state.audio.paused)state.audio.play().catch(e=>notify(getError(e)));else state.audio.pause();renderPlayer();}

boot().catch(error=>{console.error(error);app.innerHTML=`<main class="setup"><h1>BlueNote couldn't load.</h1><p>${esc(getError(error))}</p><button class="btn primary" onclick="location.reload()">Try again</button></main>`;});
