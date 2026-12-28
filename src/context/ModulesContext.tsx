import { createContext, useContext } from 'react';
import type { ModulesConfig } from '@/types';

export const DEFAULT_MODULES: ModulesConfig = {
  git: true,
  docs: true,
  ai_harness: true,
  grimoires: true,
  sanctuary: true,
  tickets: true,
  tasks: true,
  forge: true,
  terminal: true,
  ssh: true,
  onboarding_completed: true,
  active_profile: 'full',
};

const ModulesContext = createContext<ModulesConfig>(DEFAULT_MODULES);

export function ModulesProvider({
  modules,
  children,
}: {
  modules: ModulesConfig;
  children: React.ReactNode;
}) {
  return <ModulesContext.Provider value={modules}>{children}</ModulesContext.Provider>;
}

export function useModules(): ModulesConfig {
  return useContext(ModulesContext);
}
