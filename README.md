# OpenDeck

브라우저에서 Spotify를 조작하는 개인용 웹 플레이어입니다. Spotify와 제휴하거나 보증받은 서비스가 아닙니다.

- 브라우저가 지원하면 직접 재생하고, 지원하지 않으면 Spotify Connect 리모컨으로 동작합니다.
- 로그인은 Spotify 공식 페이지에서 진행합니다(Authorization Code + PKCE).

## 설정

1. [Spotify 개발자 대시보드](https://developer.spotify.com/dashboard)에서 앱을 만듭니다(Premium 필요).
2. 접속한 페이지의 주소를 Redirect URI로 등록합니다.
3. 앱의 Client ID를 페이지에 입력하고 로그인합니다.
