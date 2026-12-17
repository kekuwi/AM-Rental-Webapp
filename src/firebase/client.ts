import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export const ADMIN_EMAIL = 'kekuwi0910@gmail.com';
export const ADMIN_EMAILS = [
  'kekuwi0910@gmail.com',
  'ilyassualam455@gmail.com',
];
