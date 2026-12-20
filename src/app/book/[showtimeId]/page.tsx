import { notFound } from "next/navigation";
import Navbar from "@/components/site/Navbar";
import BookingScreen from "@/components/booking/BookingScreen";
import {
  SHOWTIMES,
  getMovie,
  getShowtime,
  getTheatre,
} from "@/data/vijayawadaData";

export function generateStaticParams() {
  return SHOWTIMES.map((s) => ({ showtimeId: s.id }));
}

export default function BookingPage({
  params,
}: {
  params: { showtimeId: string };
}) {
  const showtime = getShowtime(params.showtimeId);
  if (!showtime) notFound();

  const movie = getMovie(showtime.movieId);
  const theatre = getTheatre(showtime.theatreId);
  if (!movie || !theatre) notFound();

  // Other shows for this film on this date, for the in-page switcher strip.
  const siblings = SHOWTIMES.filter(
    (s) =>
      s.movieId === showtime.movieId &&
      s.dateKey === showtime.dateKey &&
      s.theatreId === showtime.theatreId
  );

  return (
    <main className="min-h-screen bg-[#0b0d12]">
      <Navbar />
      <BookingScreen
        showtime={showtime}
        movie={{
          id: movie.id,
          title: movie.title,
          certification: movie.certification,
          durationMins: movie.durationMins,
          poster: movie.poster,
        }}
        theatre={{ id: theatre.id, name: theatre.name, area: theatre.area }}
        siblings={siblings.map((s) => ({
          id: s.id,
          time: s.time,
          format: s.format,
          screenName: s.screenName,
          availability: s.availability,
        }))}
      />
    </main>
  );
}
