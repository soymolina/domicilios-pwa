import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'co.mensajerianexa.repartidor',
  appName: 'Mensajería Nexa',
  webDir: 'capacitor-web',
  server: {
    url: 'https://domicilios-pwa.vercel.app/driver',
    cleartext: false,
    androidScheme: 'https',
    allowNavigation: ['domicilios-pwa.vercel.app'],
    errorPath: 'index.html',
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;
