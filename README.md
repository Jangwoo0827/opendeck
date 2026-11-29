# OpenDeck

브라우저에서 Spotify를 조작하는 개인용 웹 플레이어입니다. Spotify와 제휴하거나 보증받은 서비스가 아닙니다.

- 브라우저가 지원하면 직접 재생하고, 지원하지 않으면 Spotify Connect 리모컨으로 동작합니다.
- 로그인은 Spotify 공식 페이지에서 진행합니다(Authorization Code + PKCE).

## 설정

1. [Spotify 개발자 대시보드](https://developer.spotify.com/dashboard)에서 앱을 만듭니다(Premium 필요).
2. 접속한 페이지의 주소를 Redirect URI로 등록합니다.
3. 앱의 Client ID를 페이지에 입력하고 로그인합니다.

## YouTube 버전 (`youtube.html`)

Premium 없이 YouTube 공식 플레이어로 검색·재생합니다. 광고가 나올 수 있고 백그라운드 재생은 지원하지 않습니다.

API 키는 저장소의 Actions 시크릿 `YOUTUBE_API_KEY`에서 배포할 때 주입합니다. 배포된 사이트에서는 키가 보이므로 Google Cloud에서 웹사이트와 API 제한을 반드시 설정하세요.
