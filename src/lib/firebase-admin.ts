import { cert, initializeApp, getApps, getApp, type ServiceAccount } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

function buildAdminOptions() {
  const rawServiceAccount = process.env['FIREBASE_SERVICE_ACCOUNT_JSON']?.trim();
  const projectId = process.env['FIREBASE_PROJECT_ID']?.trim() || firebaseConfig.projectId;
  if (rawServiceAccount) {
    const parsed = JSON.parse(rawServiceAccount) as ServiceAccount;
    return {
      credential: cert(parsed),
      projectId: parsed.projectId || projectId,
    };
  }
  return { projectId };
}

const adminApp = getApps().length ? getApp() : initializeApp(buildAdminOptions());

export const adminAuth = getAuth(adminApp);
