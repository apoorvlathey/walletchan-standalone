import ChainIcon from "@/components/ChainIcon";
import { resolveChainIconMeta } from "@/lib/chainIcons";
import { useBungeeChainsVersion } from "@/lib/useBungeeChainsVersion";
import { Box, Button, HStack, Text, VStack } from "@chakra-ui/react";
import { getResolvedChainById } from "@/lib/chains";
import type { NetworksInfo } from "@/types";

export function RecipientChainNotice({ expectedChainId, networksInfo, selectableChainIds, isDisabled, onSwitch }: {
  expectedChainId: number; networksInfo: NetworksInfo | undefined;
  selectableChainIds?: ReadonlySet<number>; isDisabled: boolean; onSwitch: (chainId: number) => void;
}) {
  useBungeeChainsVersion();
  const chain = getResolvedChainById(expectedChainId, networksInfo);
  const name = chain?.name ?? `Chain ${expectedChainId}`;
  const hasIcon = !!resolveChainIconMeta(expectedChainId, name).iconSrc;
  const allowed = !selectableChainIds || selectableChainIds.has(expectedChainId);
  const canSwitch = !!chain && !chain.hidden && allowed;
  return (
    <Box role="status" aria-live="polite" mt={2} p={3} borderWidth="1px" borderColor="status.warning.border" bg="surface.raised" borderRadius="lg">
      <VStack align="stretch" spacing={3}>
        <Box>
          <Text fontSize="sm" fontWeight="700">Recipient chain mismatch</Text>
          <Text fontSize="xs" color="fg.secondary" mt={1}>
            {!chain ? "Add this network in Settings → Networks before sending."
              : chain.hidden ? `Enable ${name} in Settings → Networks before sending.`
              : !allowed ? `This account cannot send on ${name}.`
              : "Switch to the recipient's network to continue."}
          </Text>
        </Box>
        {canSwitch && <Button variant="secondary" size="sm" minH="36px" isDisabled={isDisabled} onClick={() => onSwitch(expectedChainId)}>
          <HStack as="span" spacing={2}>
            <Text as="span">Switch to</Text>
            {hasIcon && <Box as="span" display="inline-flex" aria-hidden="true">
              <ChainIcon chainId={expectedChainId} chainName={name} size="18px" />
            </Box>}
            <Text as="span">{name}</Text>
          </HStack>
        </Button>}
      </VStack>
    </Box>
  );
}
