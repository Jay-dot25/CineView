'use client';
import { useState, type FormEvent } from 'react';
import { useAuthStore } from '@/store/useAuthStore';
export default function AuthForm({onSuccess,onCancel}:{onSuccess:()=>void;onCancel:()=>void}) {
  const [register,setRegister]=useState(false), [email,setEmail]=useState(''), [password,setPassword]=useState(''), [error,setError]=useState(''), [busy,setBusy]=useState(false);
  const submit=async (e:FormEvent)=>{e.preventDefault();setBusy(true);setError('');try{await useAuthStore.getState().authenticate(email,password,register);onSuccess();}catch(err){setError(err instanceof Error ? err.message : 'Authentication failed');}finally{setBusy(false);}};
  return <form onSubmit={submit} className="space-y-3 text-paper-50">
    <h2 className="font-semibold">{register ? 'Create account' : 'Sign in'}</h2>
    <p className="text-xs text-slate-400">Your selected seats will remain selected.</p>
    <label className="block text-xs">Email<input required type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} className="mt-1 w-full rounded-sm bg-ink-900 p-2 text-paper-50" /></label>
    <label className="block text-xs">Password<input required minLength={8} maxLength={128} type="password" autoComplete={register ? 'new-password' : 'current-password'} value={password} onChange={e=>setPassword(e.target.value)} className="mt-1 w-full rounded-sm bg-ink-900 p-2 text-paper-50" /></label>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    <div className="flex gap-2"><button disabled={busy} className="bg-crimson-600 px-3 py-2 text-sm">{busy ? 'Please wait…' : register ? 'Register and sign in' : 'Sign in'}</button><button type="button" onClick={onCancel} className="border border-ink-600 px-3 py-2 text-sm">Cancel</button></div>
    <button type="button" className="text-xs underline" onClick={()=>setRegister(!register)}>{register ? 'Already have an account? Sign in' : 'New here? Register'}</button>
  </form>;
}
