import { CalendarIcon } from "./icons";

const symbols = {
  dashboard: <path d="M3 3.5h5v5H3zM12 3.5h5v5h-5zM3 12h5v4.5H3zM12 12h5v4.5h-5z" />,
  academics: <path d="m1.5 7.5 8.5-4 8.5 4-8.5 4-8.5-4Zm3.5 2v4.2c2.9 2.3 7.1 2.3 10 0V9.5M18.5 7.5v5" />,
  student: <><circle cx="10" cy="6" r="3" /><path d="M3.7 17v-1.2a6.3 6.3 0 0 1 12.6 0V17" /></>,
  guardians: <><circle cx="7.5" cy="6.6" r="2.7" /><path d="M2.3 16.7v-1.1a5.2 5.2 0 0 1 10.4 0v1.1M12.7 4.2a2.7 2.7 0 0 1 0 5.1M14.5 11.5a4.7 4.7 0 0 1 3.2 4.5v.7" /></>,
  users: <><rect x="2" y="3.8" width="16" height="12.4" rx="2" /><circle cx="7.4" cy="8.5" r="1.7" /><path d="M4.5 13.2a3 3 0 0 1 5.8 0m2-5h3m-3 3h3" /></>,
  shield: <path d="M10 2.1c2.3 1.8 4.8 2.5 7 2.8v4.5c0 3.7-2.6 6.6-7 8.5-4.4-1.9-7-4.8-7-8.5V4.9c2.2-.3 4.7-1 7-2.8Zm-3.1 7.7 2 2 4.2-4.2" />,
  wallet: <><rect x="2.1" y="4.2" width="15.8" height="11.6" rx="2" /><path d="M2.5 8h15m-11.8 4h3" /></>,
  accounting: <><rect x="3.9" y="2" width="12.2" height="16" rx="1.8" /><path d="M6.8 5.5h6.4m-6.4 4H8m4 0h1.2m-6.4 3.8H8m4 0h1.2" /></>,
  book: <path d="M10 5C7.7 3.4 5.2 3.3 2.5 4.1v11.3c2.8-.8 5.4-.6 7.5 1.1 2.1-1.7 4.7-1.9 7.5-1.1V4.1c-2.7-.8-5.2-.7-7.5.9Zm0 0v11" />,
  grades: <path d="m2.2 6.5 7.8-4 7.8 4-7.8 4-7.8-4ZM2.2 10l7.8 4 7.8-4m-15.6 3.6 7.8 4 7.8-4" />,
  sections: <><rect x="7.5" y="2" width="5" height="4.2" rx="1" /><rect x="2" y="13" width="5.3" height="4.4" rx="1" /><rect x="12.7" y="13" width="5.3" height="4.4" rx="1" /><path d="M10 6.2v3.5m-5.3 3V9.7h10.6v3" /></>,
  courses: <><rect x="3.2" y="3.2" width="13.6" height="10.2" rx="1.3" /><path d="M7.5 17.3 10 13.5l2.5 3.8M7 7h6m-6 3h3" /></>,
  enrollment: <><circle cx="7.1" cy="6.4" r="3" /><path d="M1.9 16.7v-1.2a5.2 5.2 0 0 1 9.8-2.6m3.6-5v5m-2.5-2.5h5" /></>,
  period: <><circle cx="10" cy="10" r="7.5" /><path d="M10 5.6v4.8l3.1 1.8" /></>,
  menu: <path d="M2.5 4.5h15v11h-15zM7.8 4.5v11" />,
  conduct: <path d="M4 18V2.8m0 .7c3.9-2 7.6 2 12 0v8c-4.4 2-8.1-2-12 0" />,
};

export type AdminIconName = keyof typeof symbols | "calendar";

export function AdminIcon({ name, className = "size-5" }: { name: AdminIconName; className?: string }) {
  if (name === "calendar") return <CalendarIcon className={className} />;
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor"
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className}>
      {symbols[name]}
    </svg>
  );
}
