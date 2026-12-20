import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Logo } from "../../components/layout/Layouts";

function Shell({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-winter text-[#102747]">
      <header className="max-w-3xl mx-auto px-5 py-6 flex items-center justify-between"><Logo /><Link to="/" className="text-sm font-medium text-[#2c64a3] hover:underline">Back to home</Link></header>
      <main className="max-w-3xl mx-auto px-5 pb-20">
        <h1 className="font-display text-[40px] leading-tight">{title}</h1>
        <p className="text-sm text-[#4b5f7d] mt-1">Last updated {updated}</p>
        <div className="mt-8 space-y-6 text-[16px] leading-relaxed text-[#34496a] [&_h2]:font-display [&_h2]:text-[22px] [&_h2]:text-[#102747] [&_h2]:mt-8 [&_ul]:list-disc [&_ul]:pl-6 [&_li]:mt-1">{children}</div>
      </main>
    </div>
  );
}

export function Terms() {
  return (
    <Shell title="Terms of use" updated="20 December 2026">
      <p>VisibilitySim is a hackathon project that estimates winter-related travel risk from open map and weather data. By creating an account you agree to the following.</p>
      <h2>Estimates, not guarantees</h2>
      <p>Fog, visibility and risk are calculated by a model from weather data. They are not roadside measurements. A recommended route has the <strong>lowest estimated winter-related risk among the evaluated available routes</strong>; it is never guaranteed to be safe or accident-free. Always follow official road advisories, local conditions and your own judgement.</p>
      <h2>Third-party data</h2>
      <ul>
        <li>Routes: OSRM, using OpenStreetMap data (© OpenStreetMap contributors, ODbL).</li>
        <li>Weather, historical weather and elevation: Open-Meteo (CC BY 4.0, non-commercial use).</li>
        <li>Place search: Photon and Nominatim (OpenStreetMap). 3D terrain: Terrain Tiles on AWS Open Data.</li>
        <li>Google Maps and Google sign-in, when the operator has configured them, under Google's terms.</li>
      </ul>
      <p>These services can be slow, rate-limited or unavailable. When they fail, VisibilitySim shows an error rather than inventing data.</p>
      <h2>Acceptable use</h2>
      <p>Don't use VisibilitySim to overload the free data providers (for example by automating large numbers of analyses), to access other people's accounts, or to break the law.</p>
      <h2>Accounts</h2>
      <p>New accounts are standard user accounts. Administrator access is granted only by an existing administrator. We may deactivate accounts that misuse the service.</p>
    </Shell>
  );
}

export function Privacy() {
  return (
    <Shell title="Privacy" updated="20 December 2026">
      <h2>What we store</h2>
      <ul>
        <li>Your account: name, email, a hashed password (Argon2id) if you use one, and your Google account ID and email if you sign in with Google.</li>
        <li>The analyses you run (start, destination, departure time and results), journeys you save and places you save.</li>
        <li>An audit log of security events such as sign-ins, role changes and administrator actions. Passwords and tokens are never logged.</li>
      </ul>
      <h2>Who receives your data</h2>
      <p>To analyse a route, the coordinates of your start and destination are sent to the routing service (OSRM), and points along the route are sent to Open-Meteo. Place names you type are sent to the place-search services. We do not sell or share your data for advertising.</p>
      <h2>Cookies</h2>
      <p>We use one session cookie (HttpOnly) and one CSRF-protection cookie. There are no tracking cookies.</p>
      <h2>Where it is stored</h2>
      <p>In local mode, on the server's disk (SQLite and files). In AWS mode, in Amazon DynamoDB and Amazon S3 in the operator's AWS account.</p>
      <h2>Your choices</h2>
      <p>You can delete saved journeys and places at any time. To delete your account, contact the operator through the project's GitHub page.</p>
    </Shell>
  );
}
