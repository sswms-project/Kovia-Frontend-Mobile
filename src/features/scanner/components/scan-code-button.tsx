import { ScanLine } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { FontFamily, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { ScanResult } from '../scanner.types';
import { ScannerScreen } from '../screens/scanner-screen';

interface Props {
  readonly label: string;
  readonly title: string;
  readonly locationHint?: string;
  readonly disabled?: boolean;
  readonly renderIcon?: (color: string) => ReactNode;
  /** Small chip for label rows and card headers instead of a full-width button. */
  readonly compact?: boolean;
  /** Keep the scanner open after an accepted code, e.g. counting items one scan at a time. */
  readonly continuous?: boolean;
  /** Complete a multi-step scan session after the owning form has accepted all required codes. */
  readonly closeAfterScan?: () => boolean;
  /** Release the camera after the last required scan, retaining the explicit confirmation action. */
  readonly stopAfterScan?: () => boolean;
  readonly showScannedCode?: boolean;
  readonly status?: string;
  readonly onScan: (code: string) => ScanResult;
  readonly onOpen?: () => void;
  readonly onClose?: () => void;
  /** Finishes a continuous session; the scanner closes after it runs. */
  readonly confirm?: { readonly label: string; readonly disabled?: boolean; readonly onPress: () => void };
  /** Return false to keep the scanner open, e.g. after the user declines to discard unconfirmed scans. */
  readonly onBeforeClose?: () => boolean | Promise<boolean>;
}

export function ScanCodeButton({ label, title, locationHint, disabled = false, renderIcon, compact = false, continuous = false, closeAfterScan, stopAfterScan, showScannedCode = true, status, onScan, onOpen, onClose, confirm, onBeforeClose }: Props) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [scanStopped, setScanStopped] = useState(false);
  const stopped = useRef(false);
  const session = useRef(0);
  useEffect(() => () => { session.current += 1; }, []);
  function start() { session.current += 1; stopped.current = false; setScanStopped(false); onOpen?.(); setOpen(true); }
  function close() { session.current += 1; setOpen(false); onClose?.(); }
  async function requestClose() { if (!onBeforeClose || await onBeforeClose()) close(); }
  return <>
    {compact
      ? <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} hitSlop={6} onPress={start}
        style={({ pressed }) => [styles.chip, { borderColor: theme.border, backgroundColor: theme.card }, disabled && styles.inactive, pressed && styles.pressed]}>
        <ScanLine size={16} color={theme.primary} />
        <Text style={[styles.chipLabel, { color: theme.primary }]}>{label}</Text>
      </Pressable>
      : <Button label={label} variant="outline" disabled={disabled} renderIcon={renderIcon} onPress={start} />}
    <Modal visible={open && !disabled} animationType="slide" onRequestClose={() => { void requestClose(); }}>
      <View style={styles.root}>{open && !disabled && <ScannerScreen title={title} locationHint={locationHint} status={status} repeatGuardMs={continuous ? 1000 : undefined}
        showScannedCode={showScannedCode}
        scanStopped={scanStopped}
        onClose={() => { void requestClose(); }}
        confirm={confirm && { ...confirm, onPress: () => { confirm.onPress(); close(); } }}
        onScan={async (code) => {
          if (stopped.current) return false;
          const attempt = session.current;
          const accepted = await onScan(code);
          if (attempt === session.current && accepted === true) {
            if (!continuous) close();
            else if (stopAfterScan?.()) { stopped.current = true; setScanStopped(true); }
            else if (closeAfterScan?.()) await requestClose();
          }
          return accepted;
        }} />}</View>
    </Modal>
  </>;
}
const styles = StyleSheet.create({
  root: { flex: 1 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, flexShrink: 1, paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1, borderRadius: Radius.xl },
  chipLabel: { flexShrink: 1, fontFamily: FontFamily.semibold, fontSize: 13, lineHeight: 18 },
  inactive: { opacity: 0.5 },
  pressed: { opacity: 0.85 },
});
