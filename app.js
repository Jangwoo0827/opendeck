'use strict';

const $ = (id) => document.getElementById(id);
const store = Object.fromEntries(['getItem', 'setItem', 'removeItem'].map((name) =>
  [name, (key, ...rest) => localStorage[name]('opendeck:' + key, ...rest)]));
const REDIRECT_URI = location.origin + location.pathname;
const SCOPES = [
  'streaming', 'user-read-email', 'user-read-private', // Web Playback SDK 필수
  'user-read-playback-state', 'user-modify-playback-state', 'playlist-read-private',
].join(' ');

let player = null;       // 이 브라우저에서 직접 재생할 때만 사용
let localDeviceId = '';
let state = { playing: false };

const say = (msg) => { $('status').textContent = msg; };
const run = (fn) => async (...args) => {
  try { say(''); await fn(...args); } catch (e) { say(e.message); }
};

/* ---------- 로그인 (Authorization Code + PKCE) ---------- */
const base64url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(48)));

async function login(clientId) {
  if (!window.crypto?.subtle) throw new Error('HTTPS 또는 http://127.0.0.1 로 접속해야 로그인할 수 있습니다.');
  const verifier = random();
  const authState = random();
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  store.setItem('clientId', clientId);
  store.setItem('verifier', verifier);
  store.setItem('authState', authState);
  location.assign('https://accounts.spotify.com/authorize?' + new URLSearchParams({
    response_type: 'code', client_id: clientId, scope: SCOPES, redirect_uri: REDIRECT_URI,
    state: authState, code_challenge_method: 'S256',
    code_challenge: base64url(new Uint8Array(hash)),
  }));
}

async function requestToken(params) {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: store.getItem('clientId'), ...params }),
  });
  const data = await res.json();
  if (!res.ok) {
    if (data.error === 'invalid_grant') clearTokens();
    throw new Error('로그인 실패: ' + (data.error_description || data.error));
  }
  const old = JSON.parse(store.getItem('token') || '{}');
  store.setItem('token', JSON.stringify({
    access: data.access_token,
    refresh: data.refresh_token || old.refresh,
    expires: Date.now() + (data.expires_in - 60) * 1000,
  }));
}

let refreshing = null;
async function accessToken() {
  let token = JSON.parse(store.getItem('token') || 'null');
  if (!token) throw new Error('다시 로그인해 주세요.');
  if (Date.now() >= token.expires) {
    refreshing ??= requestToken({ grant_type: 'refresh_token', refresh_token: token.refresh })
      .finally(() => { refreshing = null; });
    await refreshing;
    token = JSON.parse(store.getItem('token'));
  }
  return token.access;
}

function clearTokens() {
  ['token', 'verifier', 'authState'].forEach((k) => store.removeItem(k));
}

async function finishLogin() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return;
  history.replaceState(null, '', REDIRECT_URI);
  if (q.get('state') !== store.getItem('authState')) {
    throw new Error('로그인 요청이 일치하지 않습니다. 로그인을 시작한 브라우저에서 다시 시도하세요.');
  }
  if (q.has('error')) throw new Error('로그인이 취소되었습니다: ' + q.get('error'));
  await requestToken({
    grant_type: 'authorization_code', code: q.get('code'),
    redirect_uri: REDIRECT_URI, code_verifier: store.getItem('verifier'),
  });
}

/* ---------- Web API ---------- */
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('https://api.spotify.com/v1' + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + await accessToken(),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* 본문 없는 응답 */ }
  if (!res.ok) {
    const reason = data?.error?.message || res.statusText;
    if (res.status === 404 && path.startsWith('/me/player')) {
      throw new Error('재생할 기기가 없습니다. Spotify 앱을 한 번 연 뒤 기기 새로고침을 누르세요.');
    }
    if (res.status === 429) throw new Error('요청이 너무 많습니다. 잠시 후 다시 시도하세요.');
    throw new Error(`Spotify 오류 ${res.status}: ${reason}`);
  }
  return data;
}

/* ---------- 기기와 재생 ---------- */
async function loadDevices() {
  const { devices } = await api('/me/player/devices');
  const select = $('devices');
  const previous = select.value || store.getItem('device');
  const list = devices.filter((d) => d.id && !d.is_restricted);
  if (localDeviceId && !list.some((d) => d.id === localDeviceId)) {
    list.push({ id: localDeviceId, name: 'OpenDeck' });
  }
  select.replaceChildren(...list.map((d) =>
    new Option(d.id === localDeviceId ? '이 브라우저에서 듣기' : d.name, d.id)));
  if (!list.length) select.add(new Option('기기 없음 - Spotify 앱을 열어 주세요', ''));
  const pick = list.find((d) => d.id === previous) || list.find((d) => d.is_active) || list[0];
  if (pick) select.value = pick.id;
}

const target = () => {
  const id = $('devices').value;
  return id ? '?device_id=' + encodeURIComponent(id) : '';
};
const usingLocal = () => localDeviceId && $('devices').value === localDeviceId;

async function control(action, method = 'PUT', body) {
  await api(`/me/player/${action}${target()}`, { method, body });
  setTimeout(run(poll), 600);
}

async function play(body) {
  // 모바일 자동재생 제한: 반드시 탭 이벤트 안에서 먼저 호출
  if (usingLocal()) player.activateElement();
  await control('play', 'PUT', body);
}

function render({ item, playing, position }) {
  state = { playing };
  $('toggle').textContent = playing ? '일시정지' : '재생';
  $('track').textContent = item?.name || '재생 중인 곡 없음';
  const link = item?.external_urls?.spotify;
  link ? $('track').href = link : $('track').removeAttribute('href');
  $('artist').textContent = item?.artists?.map((a) => a.name).join(', ') || '';
  const image = item?.album?.images?.at(-1)?.url;
  $('cover').hidden = !image;
  if (image) $('cover').src = image;
  $('seek').max = item?.duration_ms || 1;
  if (document.activeElement !== $('seek')) $('seek').value = position || 0;
}

async function poll() {
  const now = await api('/me/player');
  render({ item: now?.item, playing: !!now?.is_playing, position: now?.progress_ms });
}

/* ---------- 목록 ---------- */
function row(title, subtitle, image, onTap) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'item';
  if (image) {
    const img = Object.assign(document.createElement('img'), { src: image, alt: '' });
    button.append(img);
  }
  const text = document.createElement('div');
  const sub = Object.assign(document.createElement('span'), { className: 'muted', textContent: subtitle });
  text.append(title, sub);
  button.append(text);
  button.addEventListener('click', run(onTap));
  const li = document.createElement('li');
  li.append(button);
  return li;
}

async function search(query) {
  // 개발 모드의 검색 limit 상한은 10
  const data = await api('/search?' + new URLSearchParams({ q: query, type: 'track', limit: '10' }));
  const tracks = data.tracks.items.filter(Boolean);
  $('results').replaceChildren(...tracks.map((t) => row(
    t.name, t.artists.map((a) => a.name).join(', '), t.album.images.at(-1)?.url,
    () => play({ uris: [t.uri] }),
  )));
  if (!tracks.length) say('검색 결과가 없습니다.');
}

async function loadPlaylists() {
  const data = await api('/me/playlists?limit=50');
  $('playlists').replaceChildren(...data.items.filter(Boolean).map((p) => row(
    p.name, p.owner?.display_name || '', p.images?.at(-1)?.url,
    () => play({ context_uri: p.uri }),
  )));
}

/* ---------- 브라우저 직접 재생 (되는 브라우저에서만) ---------- */
function startSdk() {
  const unavailable = () => {
    $('sdkState').textContent = '이 브라우저에서는 직접 재생이 안 됩니다. 위에서 다른 기기(Spotify 앱 등)를 골라 리모컨으로 쓰세요.';
  };
  $('sdkState').textContent = '이 브라우저에서 직접 재생할 수 있는지 확인 중…';
  window.onSpotifyWebPlaybackSDKReady = () => {
    player = new Spotify.Player({
      name: 'OpenDeck',
      getOAuthToken: (cb) => accessToken().then(cb).catch((e) => say(e.message)),
      volume: 0.8,
    });
    player.addListener('ready', ({ device_id }) => {
      localDeviceId = device_id;
      $('sdkState').textContent = '이 브라우저에서 직접 재생할 수 있습니다. 기기 목록에서 선택하세요.';
      run(loadDevices)();
    });
    player.addListener('not_ready', () => { localDeviceId = ''; });
    player.addListener('initialization_error', unavailable);
    player.addListener('authentication_error', unavailable);
    player.addListener('account_error', () => { $('sdkState').textContent = '직접 재생에는 Premium 계정이 필요합니다.'; });
    player.addListener('autoplay_failed', () => say('재생 버튼을 한 번 더 눌러 주세요.'));
    player.addListener('playback_error', ({ message }) => say('재생 오류: ' + message));
    player.addListener('player_state_changed', (s) => {
      if (s && usingLocal()) {
        render({ item: sdkItem(s.track_window.current_track), playing: !s.paused, position: s.position });
      }
    });
    player.connect().then((ok) => { if (!ok) unavailable(); });
  };
  const script = document.createElement('script');
  script.src = 'https://sdk.scdn.co/spotify-player.js';
  script.onerror = unavailable;
  document.head.append(script);
}

const sdkItem = (t) => t && {
  ...t, external_urls: { spotify: t.id ? 'https://open.spotify.com/track/' + t.id : '' },
};

/* ---------- 진단 ---------- */
async function diagnose() {
  let drm = false;
  for (const robustness of ['SW_SECURE_CRYPTO', '']) {
    for (const system of ['com.widevine.alpha', 'com.apple.fps', 'com.microsoft.playready']) {
      try {
        await navigator.requestMediaKeySystemAccess(system, [{
          initDataTypes: ['cenc', 'sinf', 'skd'],
          audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"', robustness }],
        }]);
        drm = true;
      } catch { /* 지원하지 않는 방식 */ }
    }
  }
  const lines = [
    `보안 연결(HTTPS 또는 127.0.0.1): ${window.isSecureContext ? '예' : '아니오'}`,
    `DRM 재생 지원(간이 검사): ${drm ? '감지됨' : '감지 안 됨'}`,
    `브라우저 정보: ${navigator.userAgent}`,
  ];
  $('diag').replaceChildren(...lines.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
}

/* ---------- 시작 ---------- */
$('redirect').textContent = REDIRECT_URI;
$('clientId').value = store.getItem('clientId') || '';
$('loginForm').addEventListener('submit', run(async (e) => {
  e.preventDefault();
  await login($('clientId').value.trim());
}));
$('searchForm').addEventListener('submit', run(async (e) => {
  e.preventDefault();
  await search($('query').value.trim());
}));
$('logout').addEventListener('click', () => { clearTokens(); player?.disconnect(); location.reload(); });
$('refreshDevices').addEventListener('click', run(loadDevices));
$('devices').addEventListener('change', run(async () => {
  const id = $('devices').value;
  store.setItem('device', id);
  if (usingLocal()) player.activateElement();
  if (id) await api('/me/player', { method: 'PUT', body: { device_ids: [id] } });
}));
$('toggle').addEventListener('click', run(() => (state.playing ? control('pause') : play())));
$('prev').addEventListener('click', run(() => control('previous', 'POST')));
$('next').addEventListener('click', run(() => control('next', 'POST')));
$('seek').addEventListener('change', run(async () => {
  const id = $('devices').value;
  await api('/me/player/seek?' + new URLSearchParams({
    position_ms: $('seek').value, ...(id && { device_id: id }),
  }), { method: 'PUT' });
  $('seek').blur();
}));

(async () => {
  run(diagnose)();
  await run(finishLogin)();
  if (!store.getItem('token')) return;
  $('setup').hidden = true;
  $('app').hidden = $('bar').hidden = $('logout').hidden = false;
  startSdk();
  for (const load of [loadDevices, loadPlaylists, poll]) await run(load)();
  setInterval(() => { if (!document.hidden && store.getItem('token')) run(poll)(); }, 5000);
})();
