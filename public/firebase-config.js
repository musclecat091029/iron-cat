// Firebase 설정값 (Firebase 콘솔 → 프로젝트 설정 → 내 앱 → ironcat-web → 구성)
// 이 값들은 웹페이지에 공개되는 식별 정보라 비밀이 아닙니다. 데이터 보호는 firestore.rules가 맡습니다.
window.IRONCAT_FIREBASE = {
  apiKey: "AIzaSyBvjd8ILwevCRngrLUbtCR_XY2ZSyrA4XY",
  authDomain: "ironcat-150b3.firebaseapp.com",
  projectId: "ironcat-150b3",
  storageBucket: "ironcat-150b3.firebasestorage.app",
  messagingSenderId: "916059483567",
  appId: "1:916059483567:web:ff4b7f28768e017de2135a",
  measurementId: "G-BXF5RB12HF"
};

// 백그라운드 알림 서버(Netlify 함수) 주소. 앱은 Firebase Hosting, 알림 서버는 Netlify에 있어요.
window.IRONCAT_PUSH_API = "https://ironcat-gym.netlify.app/.netlify/functions";
