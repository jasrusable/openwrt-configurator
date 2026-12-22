import "@mantine/core/styles.css";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { persistDeviceReads } from "./data/persist";
import { cssVariables, theme } from "./kit/theme";

const queryClient = new QueryClient({
  // One user editing one file: refetching behind their back would only
  // fight with what they are typing.
  // Whether the browser thinks it is online says nothing here: the app is on
  // this computer or the home's router, there without the internet.
  defaultOptions: {
    queries: { refetchOnWindowFocus: false, retry: 1, networkMode: "always" },
    mutations: { networkMode: "always" },
  },
});
// What the devices last said, shown at once after a reload while it is read again.
persistDeviceReads(queryClient);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={cssVariables} defaultColorScheme="auto">
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </MantineProvider>
  </StrictMode>
);
