import { existsSync } from "node:fs";
import type { ConfigContext, ExpoConfig } from "expo/config";

// Firebase の google-services.json は鍵を含むのでリポジトリに入れない。
// EAS Build ではファイル型の環境変数 GOOGLE_SERVICES_JSON で渡し、手元では mobile/google-services.json を置く。
const googleServicesFile =
  process.env.GOOGLE_SERVICES_JSON ?? (existsSync("./google-services.json") ? "./google-services.json" : undefined);

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  android: { ...config.android, ...(googleServicesFile ? { googleServicesFile } : {}) },
});
