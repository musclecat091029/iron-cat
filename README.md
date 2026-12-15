# 근냥이짐 (IronCat) v1.5

운동 1개 = 30lb. 흑백 운동·식단·ATP 웹앱 + Google 로그인 동기화 + 그룹 + 순위 티어 + 알림.

## v1.2.1 배포 구조 (현재)
- **앱 화면 + 보안 규칙**: Firebase → https://ironcat-150b3.web.app (배지 없음, 배포 무료)
  - 고칠 때: 이 폴더에서 명령 창(cmd)을 열고 `firebase deploy --only hosting,firestore:rules`
- **알림 서버**: Netlify 함수 → GitHub `iron-cat` 저장소에 올리면 자동 배포 (1번에 15크레딧)
  - 서버 코드(`netlify/`)를 고칠 때만 GitHub에 올리면 돼요. 앱 화면만 고쳤으면 GitHub에 안 올려도 돼요.
- 예전 주소 https://ironcat-gym.netlify.app 은 새 주소로 자동 이동하는 안내 페이지(`netlify-site/`)가 떠요.

## 폴더 구성
```
public/                ← 실제 웹사이트 (Netlify에 끌어다 놓는 폴더)
  index.html           앱 화면·로직
  cloud.js             Google 로그인, 기록 동기화, 순위 집계, 백그라운드 알림 구독
  groups.js            그룹(초대 코드, 현황판, 채팅, 식단 피드, 운동 일정)
  firebase-config.js   Firebase 설정값 (채워져 있음)
  sw.js                오프라인 캐시 + 알림 표시
  assets/              이미지·아이콘·폰트
netlify/               백그라운드 알림 서버(선택) — GitHub로 배포할 때만 쓰임
firestore.rules        Firestore 보안 규칙 → Firebase 콘솔에 붙여넣기
netlify.toml, package.json, firebase.json, .firebaserc
```

## 업데이트하는 법 (지금처럼 드래그 배포)
1. **Firestore 보안 규칙 교체 (v1.2에서 꼭 필요)**
   `firestore.rules`를 메모장으로 열어 전체 복사 → Firebase 콘솔 → Firestore → 규칙 → 전체 지우고 붙여넣기 → 게시.
   (그룹·순위·알림 저장소가 새로 생겨서 규칙을 안 바꾸면 그룹과 티어가 안 돼요)
2. Netlify → ironcat-gym → **Drop new files** → `public` 폴더를 끌어다 놓기
3. 사이트를 새로고침(필요하면 한 번 더). 앞으로 파일을 고치면 `public/sw.js`의 VERSION 숫자를 올리세요 (현재 ironcat-v1.2.0).

## v1.5 추가
- 친구 알림: 그룹 현황판의 "콕 찌르기"(같은 친구 30분에 한 번), 그룹 메시지·친구 식단·친구 운동 공유 알림. 서버 함수 `netlify/functions/notify-event.mjs`가 Firestore에 저장된 실제 문서를 읽어 보냄.
- 알림 설정 기본값을 모두 켬(예전 사용자도 한 번 켜짐). 알림이 허용된 기기는 "앱을 닫아도 받기"도 자동으로 켜짐.
- 보안 규칙: `groups/{gid}/pokes`(받은 사람만 읽기), 알림 설정 항목 수 제한 12→20.

## v1.4 추가
- 그룹 운동 피드(`groups/{gid}/wfeed`): 운동 기록이 자동으로 그룹에 공유되고, 사람·날짜별로 묶여 보여요. 사진 인증을 나중에 더하면 피드에도 반영. 스위치로 끌 수 있어요.
- 업데이트가 바로 반영되도록 js/html 캐시 정책 변경(v1.3.2).

## v1.3 추가
- 공용 사전: 직접 입력한 음식(100g당 값)과 새 운동 이름이 Firestore `foods`, `exercises`에 저장되어 모든 사용자가 검색·자동완성으로 같이 써요. 많이 쓴 순서로 보여요. 올린 사람만 지울 수 있어요.

## v1.2.2 추가
- 식단 자동 공유(그룹 탭 → 식단 피드에서 끄기 가능), 식단을 지우면 피드에서도 삭제
- 그룹 관리자(만든 사람): 멤버 추방(재가입 차단)·추방 해제, 모든 채팅·피드·일정 삭제

## 기능 요약
- **그룹**: 그룹 탭에서 만들기 → 6자리 초대 코드 → 친구가 코드로 참여. 이번 달 lb 현황판, 채팅(사진 가능), 식단 공유 피드, 운동 일정 + 참여/미정/불참 투표. 방장은 멤버 내보내기·그룹 삭제 가능.
  그룹원에게는 닉네임·오늘 출석·이번 달 lb·연속 일수·티어만 보여요. 키·체중은 공유되지 않아요.
- **티어**: 이번 달 전체 사용자 중 lb 순위(상위 %)로 결정. 챌린저 1% · 마스터 5% · 다이아 10% · 플래티넘 20% · 골드 35% · 실버 55% · 브론즈 80% · 아이언 나머지. 매월 1일 새 순위표로 시작. 로그인해야 순위가 매겨져요.
- **음식**: 110가지 기본 음식(100g당 대략값) + 검색. 직접 입력한 음식은 다음부터 목록 맨 위에.
- **알림**: 끼니별 식단 알림, 운동 재촉 알림(간격·시간대·말투·하루 최대·운동한 날 쉬기), 연속 기록 위기 알림.
  - 드래그 배포만으로는 **앱(탭)이 열려 있을 때** 울려요.
  - **앱을 닫아도 받으려면** 아래 "백그라운드 알림 켜기"를 해야 해요.

## 백그라운드 알림 켜기 (선택, 무료)
앱을 닫아도 알림을 보내려면 10분마다 도는 작은 서버(Netlify 예약 함수)가 필요해요. 드래그 배포는 함수를 못 올려서, GitHub에 올린 뒤 Netlify와 연결해야 해요. 명령어 입력은 없어요.

1. **GitHub 저장소 만들기**: github.com 가입 → 오른쪽 위 + → New repository → 이름 `ironcat` → Create.
   "uploading an existing file" 링크 → 이 폴더(**public 폴더가 아니라 그 바깥 전체**)의 파일·폴더를 끌어다 놓기 → Commit changes.
2. **Netlify를 GitHub에 연결**: Netlify → ironcat-gym → Project configuration → Build & deploy → **Link repository** → GitHub → `ironcat` 저장소 선택.
   빌드 설정은 netlify.toml이 알아서 채워요 (Publish directory: public).
3. **Firebase 서비스 계정 키 넣기**: Firebase 콘솔 → ⚙ 프로젝트 설정 → **서비스 계정** → "새 비공개 키 생성" → JSON 파일이 받아짐.
   Netlify → Project configuration → **Environment variables** → Add a variable
   - Key: `FIREBASE_SERVICE_ACCOUNT`
   - Value: 받은 JSON 파일을 메모장으로 열어 **전체 내용**을 붙여넣기
   - (선택) `CONTACT_EMAIL`: 본인 이메일
   ⚠ 이 JSON은 비밀번호와 같아요. GitHub에 올리거나 다른 사람에게 보내지 마세요.
4. Netlify → Deploys → **Trigger deploy → Deploy site**.
5. 앱 → 설정 → "앱을 닫아도 받기" 켜기 → **테스트 알림**으로 확인.
   - 아이폰은 사파리에서 공유 → **홈 화면에 추가**한 앱에서만 웹 푸시가 돼요.

## 알아두기
- lb·순위는 각자 기기에서 올린 기록을 믿고 계산해요(서버 검증 없음). 사진 인증도 사진 자체는 서버에 저장하지 않아요.
- 채팅 사진과 식단 공유 사진은 작은 흑백 썸네일(최대 약 85KB)로만 저장돼요.
- Firebase 무료(Spark) 요금제 안에서 동작해요. Netlify 무료 플랜도 예약 함수를 지원해요(사용량에 따라 크레딧 소모).
