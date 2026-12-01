import { createContext, useContext } from 'react';

export type Session = { signedIn: boolean | null; setSignedIn: (v: boolean) => void };
export const SessionContext = createContext<Session>({ signedIn: null, setSignedIn: () => {} });
export const useSession = () => useContext(SessionContext);
