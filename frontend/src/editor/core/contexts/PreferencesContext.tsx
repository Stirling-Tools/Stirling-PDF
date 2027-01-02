import React, { createContext, useContext, useState, useCallback } from "react";
import {
  preferencesService,
  UserPreferences,
} from "@editor/services/preferencesService";

interface PreferencesContextValue {
  preferences: UserPreferences;
  updatePreference: <K extends keyof UserPreferences>(
    key: K,
    value: UserPreferences[K],
  ) => void;
  resetPreferences: () => void;
  /** `enforced` values override the user's own choice until the next call. */
  updateServerDefaults: (
    defaults: Partial<UserPreferences>,
    enforced?: Partial<UserPreferences>,
  ) => void;
  /** True when the server sets this preference for every user. */
  isPreferenceEnforced: (key: keyof UserPreferences) => boolean;
}

const PreferencesContext = createContext<PreferencesContextValue | undefined>(
  undefined,
);

export const PreferencesProvider: React.FC<{
  children: React.ReactNode;
}> = ({ children }) => {
  const [preferences, setPreferences] = useState<UserPreferences>(() => {
    // Load preferences synchronously on mount with hardcoded defaults
    return preferencesService.getAllPreferences();
  });
  const [enforced, setEnforced] = useState<Partial<UserPreferences>>({});

  const updatePreference = useCallback(
    <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
      preferencesService.setPreference(key, value);
      // Stored all the same, so lifting the policy brings the choice back.
      if (preferencesService.isEnforced(key)) return;
      setPreferences((prev) => ({
        ...prev,
        [key]: value,
      }));
    },
    [],
  );

  const resetPreferences = useCallback(() => {
    preferencesService.clearAllPreferences();
    setPreferences(preferencesService.getAllPreferences());
  }, []);

  const updateServerDefaults = useCallback(
    (
      defaults: Partial<UserPreferences>,
      nextEnforced: Partial<UserPreferences> = {},
    ) => {
      preferencesService.setServerDefaults(defaults, nextEnforced);
      setEnforced(nextEnforced);
      setPreferences(preferencesService.getAllPreferences());
    },
    [],
  );

  const isPreferenceEnforced = useCallback(
    (key: keyof UserPreferences) =>
      key in enforced && enforced[key] !== undefined,
    [enforced],
  );

  return (
    <PreferencesContext.Provider
      value={{
        preferences,
        updatePreference,
        resetPreferences,
        updateServerDefaults,
        isPreferenceEnforced,
      }}
    >
      {children}
    </PreferencesContext.Provider>
  );
};

export const usePreferences = (): PreferencesContextValue => {
  const context = useContext(PreferencesContext);
  if (!context) {
    throw new Error("usePreferences must be used within a PreferencesProvider");
  }
  return context;
};
