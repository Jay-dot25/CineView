import { create } from 'zustand';
import { advanceAuthEpoch, currentAuthEpoch } from '@/lib/authEpoch';
export interface User { id: string; email: string }
export interface Reservation { id: string; showtimeId: string; seatIds: string[]; status: string }
type State = {
  user: User | null; checked: boolean; reservations: Reservation[]; generation: number;
  refresh: () => Promise<void>; loadReservations: () => Promise<void>;
  authenticate: (email:string, password:string, register:boolean) => Promise<void>;
  signOut: () => Promise<void>;
};
async function authPost(path:string, body:object) {
  const res = await fetch(`/api/auth/${path}`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const json = await res.json(); if (!res.ok) throw new Error(json.error || 'Authentication failed'); return json;
}
export const useAuthStore = create<State>((set,get) => ({
  user:null, checked:false, reservations:[], generation:currentAuthEpoch(),
  refresh: async () => { const generation=currentAuthEpoch(); try { const r=await fetch('/api/auth/me',{cache:'no-store'}); const data=await r.json(); if(generation!==currentAuthEpoch())return; const user=r.ok ? data.user : null; if((get().user?.id ?? null)!==(user?.id ?? null)){const next=advanceAuthEpoch();set({user,checked:true,generation:next,reservations:[]});}else set({user,checked:true}); if(r.ok) await get().loadReservations(); } catch { if(generation===currentAuthEpoch())set({checked:true}); } },
  loadReservations: async () => { const generation=currentAuthEpoch();const r=await fetch('/api/seats?reservations=1',{cache:'no-store'}); if(r.ok) {const data=await r.json();if(generation===currentAuthEpoch())set({reservations:data.bookings});} },
  authenticate: async (email,password,register) => { const generation=advanceAuthEpoch();set({generation,reservations:[]});if(register) await authPost('register',{email,password}); await authPost('login',{email,password}); const response=await fetch('/api/auth/me',{cache:'no-store'}); const data=await response.json(); if(generation!==currentAuthEpoch())throw new Error('Session changed while signing in.');if(!response.ok || !data.user) throw new Error('Sign-in session could not be established. Check your browser cookie settings and connection.'); set({user:data.user,checked:true}); void get().loadReservations().catch(()=>{}); },
  signOut: async () => { const generation=advanceAuthEpoch();set({generation,reservations:[]});await authPost('logout',{});if(generation===currentAuthEpoch())set({user:null,checked:true,reservations:[]}); },
}));
