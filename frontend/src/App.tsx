// The routes. A HashRouter, so every page works from any static host (the Xano Engine's included) with no
// rewrite rule for deep links.
import { createHashRouter, Navigate, RouterProvider } from "react-router";
import { Welcome } from "./pages/Welcome";
import { Orgs } from "./pages/Orgs";
import { Shell } from "./pages/Shell";
import { TicketList, NewTicket } from "./pages/Tickets";
import { TicketView } from "./pages/TicketView";
import { Customers, CustomerView } from "./pages/Customers";
import { Team } from "./pages/Team";
import { Audit, Macros, ServiceLevels, Webhooks } from "./pages/Settings";
import { Invite, Support } from "./pages/Public";

const router = createHashRouter([
  { path: "/", element: <Welcome /> },
  { path: "/orgs", element: <Orgs /> },
  { path: "/support/:slug", element: <Support /> },
  { path: "/invite/:token", element: <Invite /> },
  {
    path: "/orgs/:orgId",
    element: <Shell />,
    children: [
      { index: true, element: <Navigate to="tickets" replace /> },
      { path: "tickets", element: <TicketList /> },
      { path: "tickets/new", element: <NewTicket /> },
      { path: "tickets/:ticketId", element: <TicketView /> },
      { path: "customers", element: <Customers /> },
      { path: "customers/:customerId", element: <CustomerView /> },
      { path: "team", element: <Team /> },
      { path: "service-levels", element: <ServiceLevels /> },
      { path: "webhooks", element: <Webhooks /> },
      { path: "macros", element: <Macros /> },
      { path: "audit", element: <Audit /> },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
