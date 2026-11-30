import { Button, FormControl, FormErrorMessage, FormLabel, Input, Text, VStack } from "@chakra-ui/react";
import { OnboardingCanvas, OnboardingFooter, OnboardingHeader } from "./OnboardingShell";
import { useOnboardingEthereumRpc } from "./useOnboardingEthereumRpc";

export function EthereumRpcSetupStep({ onBack }: { onBack: () => void }) {
  const { rpcUrl, setRpcUrl, isLoading, isSaving, error, save } = useOnboardingEthereumRpc(onBack);
  return (
    <OnboardingCanvas
      header={<OnboardingHeader onBack={isSaving ? undefined : onBack} />}
      footer={<OnboardingFooter>
        <Button variant="brand" size="lg" w="full" type="submit" form="onboarding-rpc-form"
          isDisabled={isLoading || !rpcUrl.trim()} isLoading={isSaving} loadingText="Checking RPC…">
          Save RPC
        </Button>
      </OnboardingFooter>}
    >
      <VStack as="form" id="onboarding-rpc-form" align="stretch" spacing={6} onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <VStack align="stretch" spacing={2}>
          <Text as="h1" fontSize="2xl" fontWeight="700" letterSpacing="-0.02em">Ethereum RPC</Text>
          <Text fontSize="sm" color="text.secondary">
            Choose your RPC before adding an account. It stays in use throughout setup and in your wallet.
          </Text>
        </VStack>
        <FormControl isInvalid={!!error} isDisabled={isLoading || isSaving}>
          <FormLabel htmlFor="onboarding-ethereum-rpc">RPC URL</FormLabel>
          <Input id="onboarding-ethereum-rpc" value={rpcUrl} onChange={(event) => setRpcUrl(event.target.value)}
            placeholder={isLoading ? "Loading settings…" : "Enter RPC URL"} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          <FormErrorMessage>{error}</FormErrorMessage>
        </FormControl>
      </VStack>
    </OnboardingCanvas>
  );
}
