import { useEffect, useState } from "react";
import { localConnectionIcon } from "./connectionIcon";

/** Icon lookup is independent of reputation and never delays Connect. */
export function useDappConnectionFavicon(
  requestId: string,
): string | undefined {
  const [state, setState] = useState<{ requestId: string; src?: string }>({
    requestId: "",
  });
  useEffect(() => {
    let active = true;
    void chrome.runtime
      .sendMessage({ type: "getDappConnectionFavicon", requestId })
      .then((response) => {
        if (active)
          setState({
            requestId,
            src: response?.success
              ? localConnectionIcon(response.favicon)
              : undefined,
          });
      })
      .catch(() => {
        if (active) setState({ requestId });
      });
    return () => {
      active = false;
    };
  }, [requestId]);
  return state.requestId === requestId ? state.src : undefined;
}
