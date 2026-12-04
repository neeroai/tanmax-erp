// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useEffect, useRef, useState } from "react";

/** Keep a dialog mounted from submit until validation and the request finish. */
export function useSubmissionGuard(validating: boolean, submitting: boolean) {
  const pendingRef = useRef(false);
  const [guarded, setGuarded] = useState(false);
  useEffect(() => {
    if (guarded && !validating && !submitting) {
      pendingRef.current = false;
      setGuarded(false);
    }
  }, [guarded, validating, submitting]);
  return {
    pendingRef,
    guarded,
    begin: () => {
      pendingRef.current = true;
      setGuarded(true);
    }
  };
}
