'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import type { Profile } from '@/types/database';
import {
  getCurrentProfile,
  getDrivers,
  isDemoMode,
  loginDemoAsDriver,
  signOutUser,
  subscribeRealtime,
} from '@/lib/dataService';

interface DriverSessionContextValue {
  currentProfile: Profile | null;
  driver: Profile | null;
  demoDrivers: Profile[];
  demoMode: boolean;
  loadingSession: boolean;
  switchingDriver: boolean;
  activateDemoDriver: (driverId?: string) => Promise<void>;
  refreshSession: () => Promise<void>;
  setDriverSnapshot: (updated: Profile) => void;
  logoutDriver: () => Promise<void>;
}

const DriverSessionContext = createContext<DriverSessionContextValue | null>(
  null
);

export function DriverSessionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [demoMode] = useState<boolean>(() => isDemoMode());
  const [currentProfile, setCurrentProfile] = useState<Profile | null>(null);
  const [demoDrivers, setDemoDrivers] = useState<Profile[]>([]);
  const [loadingSession, setLoadingSession] = useState<boolean>(true);
  const [switchingDriver, setSwitchingDriver] = useState<boolean>(false);

  const refreshSession = useCallback(async () => {
    const [profile, driversList] = await Promise.all([
      getCurrentProfile(),
      demoMode ? getDrivers() : Promise.resolve<Profile[]>([]),
    ]);
    setCurrentProfile(profile);
    setDemoDrivers(driversList);
    setLoadingSession(false);
  }, [demoMode]);

  useEffect(() => {
    let mounted = true;

    Promise.all([
      getCurrentProfile(),
      demoMode ? getDrivers() : Promise.resolve<Profile[]>([]),
    ])
      .then(([profile, driversList]) => {
        if (!mounted) return;
        setCurrentProfile(profile);
        setDemoDrivers(driversList);
        setLoadingSession(false);
      })
      .catch(() => {
        if (!mounted) return;
        setLoadingSession(false);
      });

    const unsubscribe = subscribeRealtime(() => {
      Promise.all([
        getCurrentProfile(),
        demoMode ? getDrivers() : Promise.resolve<Profile[]>([]),
      ])
        .then(([profile, driversList]) => {
          if (!mounted) return;
          setCurrentProfile(profile);
          setDemoDrivers(driversList);
        })
        .catch(() => {
          // Ignorar errores transitorios de sincronización
        });
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [demoMode]);

  const activateDemoDriver = useCallback(async (driverId?: string) => {
    setSwitchingDriver(true);
    try {
      const chosen = await loginDemoAsDriver(driverId);
      const driversList = await getDrivers();
      setCurrentProfile(chosen);
      setDemoDrivers(driversList);
    } finally {
      setSwitchingDriver(false);
    }
  }, []);

  const setDriverSnapshot = useCallback((updated: Profile) => {
    setCurrentProfile(updated);
    setDemoDrivers((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
  }, []);

  const logoutDriver = useCallback(async () => {
    await signOutUser();
    setCurrentProfile(null);
  }, []);

  const driver =
    currentProfile && currentProfile.role === 'driver' ? currentProfile : null;

  return (
    <DriverSessionContext.Provider
      value={{
        currentProfile,
        driver,
        demoDrivers,
        demoMode,
        loadingSession,
        switchingDriver,
        activateDemoDriver,
        refreshSession,
        setDriverSnapshot,
        logoutDriver,
      }}
    >
      {children}
    </DriverSessionContext.Provider>
  );
}

export function useDriverSession(): DriverSessionContextValue {
  const ctx = useContext(DriverSessionContext);
  if (!ctx) {
    throw new Error(
      'useDriverSession debe usarse dentro de un DriverSessionProvider'
    );
  }
  return ctx;
}
