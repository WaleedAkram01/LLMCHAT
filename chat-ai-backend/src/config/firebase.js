import { initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import logger from "../utils/logger.js";

const firebaseConfig = {
  apiKey: "AIzaSyCfra_MV_Q-Xst-aLrBrrvJnrpHAR3CJ2c",
  authDomain: "myloginproject-b2e53.firebaseapp.com",
  projectId: "myloginproject-b2e53",
  storageBucket: "myloginproject-b2e53.firebasestorage.app",
  messagingSenderId: "522513859062",
  appId: "1:522513859062:web:0915abe5c2a63a586747d7",
  measurementId: "G-3L95YH8NG7",
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
logger.debug("Firebase initialized, db object created");
export { db };
