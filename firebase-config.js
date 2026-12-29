// Paste your Firebase web app config here (see SETUP.md). Until you do, the app runs in
// "local mode": data is saved in each browser only and nothing is shared between devices.
export const firebaseConfig = {
  apiKey: 'PASTE_API_KEY',
  authDomain: 'PASTE_PROJECT_ID.firebaseapp.com',
  projectId: 'PASTE_PROJECT_ID',
  appId: 'PASTE_APP_ID',
};

export const FIREBASE_ENABLED = !String(firebaseConfig.apiKey).startsWith('PASTE');
