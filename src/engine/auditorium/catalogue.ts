import { auditoriumSpecSchema } from './schema';
/** Only accept a catalogue entry when the booking identifier matches its geometry. */
export async function fetchAuditoriumSpecs(signal?:AbortSignal) {
  const response=await fetch('/api/showtimes',{cache:'no-store',signal});
  if(!response.ok) throw new Error('Unable to load auditoriums');
  const data:unknown=await response.json();
  if(!data || typeof data!=='object' || !('showtimes' in data) || !Array.isArray(data.showtimes)) throw new Error('Invalid auditorium catalogue');
  return data.showtimes.map((entry:unknown)=>{
    if(!entry || typeof entry!=='object' || !('id' in entry) || !('spec' in entry)) throw new Error('Invalid auditorium entry');
    const spec=auditoriumSpecSchema.parse(entry.spec);
    if(entry.id!==spec.id) throw new Error('Showtime does not match its geometry');
    return spec;
  });
}
