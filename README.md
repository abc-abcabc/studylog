# StudyLog

내가 들은 **연수**를 기록하고 **커리어**를 함께 관리하는 개인 웹앱입니다. (Vite + 바닐라 JS + Firebase)

## 기능
- **대시보드**: 올해/누적 이수 시간, 연도별 이수 시간 차트, 진행·예정 연수, 현재 커리어, 커리어 목표 체크리스트
- **연수**: 연수명·기관·분류·기간·시간·이수번호·연수 내용·배운 점·태그·만족도·링크 기록, 검색/연도/상태/분류 필터
- **커리어**: 근무·학력·자격·수상·프로젝트 타임라인
- **설정**: JSON 백업/복원, 연수 CSV 내보내기

## 시작하기
1. [Firebase 콘솔](https://console.firebase.google.com)에서 프로젝트 생성 → Authentication(이메일/비밀번호) 사용 설정 → Firestore 생성
2. `firestore.rules` 내용을 Firestore 규칙에 붙여넣고 게시 (본인 데이터만 접근 가능)
3. 웹 앱을 등록하고 `.env.example`을 `.env`로 복사해 값 입력
4. `npm install` → `npm run dev`

> 개인 전용이라면 가입 후 Firebase Authentication 설정에서 신규 가입을 막아두는 것을 권장합니다.

## 데이터 구조
`users/{uid}/trainings`, `users/{uid}/careers`, `users/{uid}/goals`
