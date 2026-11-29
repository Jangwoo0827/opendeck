'use strict';

const $ = (id) => document.getElementById(id);
const KEY = 'opendeck:youtubeKey';
const QUEUE = 'opendeck:youtubeQueue';
const siteKey = window.OPENDECK_YOUTUBE_KEY || ''; // 배포 때 주입된 키
const apiKey = () => siteKey || localStorage.getItem(KEY);
const MAX_AGE = 30 * 24 * 3600 * 1000; // API에서 받은 정보는 30일까지만 보관

let queue = [];
let current = -1;
let player = null;
let ready = false;

const say = (msg) => { $('status').textContent = msg; };

function loadQueue() {
  try {
    const saved = JSON.parse(localStorage.getItem(QUEUE));
    if (saved && Date.now() - saved.savedAt < MAX_AGE) return saved.items;
  } catch { /* 저장된 값이 손상된 경우 */ }
  localStorage.removeItem(QUEUE);
  return [];
}

function saveQueue() {
  if (!queue.length) return localStorage.removeItem(QUEUE);
  const old = JSON.parse(localStorage.getItem(QUEUE) || 'null');
  localStorage.setItem(QUEUE, JSON.stringify({ savedAt: old?.savedAt || Date.now(), items: queue }));
}

// 검색 결과의 제목은 HTML 엔티티(&amp; 등)가 섞여서 온다
const decode = (text) => new DOMParser().parseFromString(text, 'text/html').documentElement.textContent;

async function search(query) {
  const res = await fetch('https://www.googleapis.com/youtube/v3/search?' + new URLSearchParams({
    key: apiKey(), q: query, part: 'snippet', type: 'video',
    videoCategoryId: '10', videoEmbeddable: 'true', maxResults: '25',
  }));
  const data = await res.json();
  if (!res.ok) {
    const reason = data.error?.errors?.[0]?.reason || '';
    if (/quota|rateLimit/i.test(reason)) throw new Error('검색 한도를 넘었습니다. 한도가 초기화된 뒤 다시 시도하세요.');
    throw new Error(`YouTube 오류 ${res.status}: ${data.error?.message || res.statusText} (API 키와 제한 설정을 확인하세요)`);
  }
  return data.items.map((item) => ({
    id: item.id.videoId,
    title: decode(item.snippet.title),
    channel: decode(item.snippet.channelTitle),
    image: item.snippet.thumbnails.default.url,
  }));
}

function row(track, onTap) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'item';
  const img = Object.assign(document.createElement('img'), { src: track.image, alt: '' });
  const text = document.createElement('div');
  const sub = Object.assign(document.createElement('span'), { className: 'muted', textContent: track.channel });
  text.append(track.title, sub);
  button.append(img, text);
  button.addEventListener('click', onTap);
  const li = document.createElement('li');
  li.append(button);
  return li;
}

function renderQueue() {
  $('queue').replaceChildren(...queue.map((track, i) => {
    const li = row(track, () => play(i));
    if (i === current) li.className = 'playing';
    const remove = Object.assign(document.createElement('button'), {
      type: 'button', className: 'ghost', textContent: '삭제',
    });
    remove.setAttribute('aria-label', track.title + ' 삭제');
    remove.addEventListener('click', () => removeAt(i));
    li.append(remove);
    return li;
  }));
  $('now').textContent = queue[current]?.title || '재생 중인 곡 없음';
}

function play(index) {
  if (!queue[index]) return;
  if (!ready) return say('플레이어를 준비하고 있습니다. 잠시 후 다시 눌러 주세요.');
  say('');
  current = index;
  player.loadVideoById(queue[index].id);
  renderQueue();
}

function add(track) {
  queue.push(track);
  saveQueue();
  if (current < 0) return play(queue.length - 1);
  renderQueue();
  say('대기열에 추가했습니다.');
}

function removeAt(index) {
  queue.splice(index, 1);
  saveQueue();
  if (index < current) current -= 1;
  else if (index === current) {
    current = -1;
    if (ready) player.stopVideo();
  }
  renderQueue();
}

function createPlayer() {
  if (window.YT) return;
  window.onYouTubeIframeAPIReady = () => {
    player = new YT.Player('player', {
      width: '100%', height: '100%',
      playerVars: { playsinline: 1 },
      events: {
        onReady: () => { ready = true; },
        onStateChange: ({ data }) => {
          $('toggle').textContent = data === YT.PlayerState.PLAYING ? '일시정지' : '재생';
          if (data === YT.PlayerState.ENDED) play(current + 1);
        },
        onError: () => {
          say('이 영상은 여기서 재생할 수 없습니다. 다음 곡으로 넘어갑니다.');
          const failed = current;
          setTimeout(() => { if (current === failed) play(failed + 1); }, 1500);
        },
        onAutoplayBlocked: () => say('재생 버튼을 눌러 주세요.'),
      },
    });
  };
  const script = document.createElement('script');
  script.src = 'https://www.youtube.com/iframe_api';
  script.onerror = () => say('YouTube 플레이어를 불러오지 못했습니다. 광고 차단 기능이나 네트워크를 확인하세요.');
  document.head.append(script);
}

function showApp() {
  const hasKey = !!apiKey();
  $('setup').hidden = hasKey;
  $('app').hidden = !hasKey;
  $('resetKey').hidden = !hasKey || !!siteKey;
  if (hasKey) createPlayer();
}

$('keyForm').addEventListener('submit', (e) => {
  e.preventDefault();
  localStorage.setItem(KEY, $('key').value.trim());
  $('key').value = '';
  say('');
  showApp();
});
$('resetKey').addEventListener('click', () => {
  localStorage.removeItem(KEY);
  location.reload();
});
$('searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = e.submitter || $('searchForm').querySelector('button');
  button.disabled = true;
  say('검색 중…');
  try {
    const tracks = await search($('query').value.trim());
    $('results').replaceChildren(...tracks.map((t) => row(t, () => add(t))));
    say(tracks.length ? '' : '검색 결과가 없습니다.');
  } catch (error) {
    say(error.message);
  } finally {
    button.disabled = false;
  }
});
$('toggle').addEventListener('click', () => {
  if (current < 0) return play(0);
  player.getPlayerState() === YT.PlayerState.PLAYING ? player.pauseVideo() : player.playVideo();
});
$('prev').addEventListener('click', () => play(current - 1));
$('next').addEventListener('click', () => play(current + 1));
$('clear').addEventListener('click', () => {
  queue = [];
  current = -1;
  saveQueue();
  if (ready) player.stopVideo();
  renderQueue();
});

queue = loadQueue();
renderQueue();
showApp();
