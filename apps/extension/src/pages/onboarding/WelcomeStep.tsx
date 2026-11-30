import { Box, Button, VisuallyHidden, VStack } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import UnlockMascot from "@/components/UnlockMascot";
import { UNLOCK_SUCCESS_HOLD_MS, UNLOCK_SUCCESS_REDUCED_MOTION_HOLD_MS } from "@/app/unlockRouting";
import { playInteractionSound } from "@/sounds/soundManager";
import { OnboardingCanvas, OnboardingHeader } from "./OnboardingShell";

export function WelcomeStep({ onCreate, onImport, onConfigureRpc }: { onCreate: () => void; onImport: () => void; onConfigureRpc: () => void }) {
  const [isCelebrating, setIsCelebrating] = useState(false);
  const navigationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (navigationTimer.current !== null) clearTimeout(navigationTimer.current);
  }, []);

  const chooseFlow = (onContinue: () => void) => {
    if (navigationTimer.current !== null) return;
    setIsCelebrating(true);
    void playInteractionSound("unlockSuccess");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    navigationTimer.current = setTimeout(
      onContinue,
      reducedMotion ? UNLOCK_SUCCESS_REDUCED_MOTION_HOLD_MS : UNLOCK_SUCCESS_HOLD_MS,
    );
  };

  return (
    <OnboardingCanvas morph header={<OnboardingHeader />} footer={
      <Box display="flex" justifyContent="flex-end" flexShrink={0} px={3} pb="calc(8px + env(safe-area-inset-bottom, 0px))">
        <Button variant="ghost" size="sm" minH="44px" color="text.secondary" isDisabled={isCelebrating} onClick={onConfigureRpc}>
          Configure Ethereum RPC
        </Button>
      </Box>
    }>
      <VStack align="center" justify="center" minH="calc(100dvh - 240px)" spacing={8}>
        <Box boxSize={{ base: "144px", sm: "180px" }} aria-hidden="true">
          <UnlockMascot state={isCelebrating ? "success" : "attentive"} />
        </Box>
        <VisuallyHidden as="h1">Set up your wallet</VisuallyHidden>
        <VStack w="full" spacing={3}>
          <Button variant="brand" size="lg" w="full" isDisabled={isCelebrating} onClick={() => chooseFlow(onCreate)}>Create new wallet</Button>
          <Button variant="secondary" size="lg" w="full" h="auto" minH="48px" py={3} whiteSpace="normal" isDisabled={isCelebrating} onClick={() => chooseFlow(onImport)}>
            Import or connect existing account
          </Button>
        </VStack>
      </VStack>
    </OnboardingCanvas>
  );
}
