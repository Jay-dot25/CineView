import { create } from 'zustand';
export interface User { id: string; email: string }
export interface Reservation { id: string; showtimeId: string; seatIds: string[]; status: string }
type State = {
  user: User | null; checked: boolean; reservations: Reservation[];
  refresh: () => Promise<void>; loadReservations: () => Promise<void>;
  authenticate: (email:string, password:string, register:boolean) => Promise<void>;
  signOut: () => Promise<void>;
};
async function authPost(path:string, body:object) {
  const res = await fetch(`/api/auth/${path}`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const json = await res.json(); if (!res.ok) throw new Error(json.error || 'Authentication failed'); return json;
}
export const useAuthStore = create<State>((set,get) => ({
  user:null, checked:false, reservations:[],
  refresh: async () => { try { const r=await fetch('/api/auth/me',{cache:'no-store'}); const data=await r.json(); set({user:r.ok ? data.user : null,checked:true}); if(r.ok) await get().loadReservations(); } catch { set({checked:true}); } },
  loadReservations: async () => { const r=await fetch('/api/seats?reservations=1',{cache:'no-store'}); if(r.ok) {const data=await r.json(); set({reservations:data.bookings});} },
  authenticate: async (email,password,register) => { if(register) await authPost('register',{email,password}); await authPost('login',{email,password}); const response=await fetch('/api/auth/me',{cache:'no-store'}); const data=await response.json(); if(!response.ok || !data.user) throw new Error('Sign-in session could not be established. Check your browser cookie settings and connection.'); set({user:data.user,checked:true}); void get().loadReservations().catch(()=>{}); },
  signOut: async () => { await authPost('logout',{}); set({user:null,checked:true,reservations:[]}); },
}));
