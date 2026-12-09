import { Modal, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScannerScreen } from '@/features/scanner/screens/scanner-screen';
import { useTheme } from '@/hooks/use-theme';
import { LookupKindSwitch } from './lookup-kind-switch';
import type { LookupInput } from '../../inventory-lookup.schema';

interface BarcodeCameraProps {
  readonly visible: boolean;
  readonly onScan: (value: string) => void;
  readonly onClose: () => void;
  readonly onFailure: () => void;
  readonly kind: LookupInput['kind'];
  readonly onKindChange: (kind: LookupInput['kind']) => void;
  readonly warehouseName?: string;
}
export function BarcodeCamera({ visible, onScan, onClose, onFailure, kind, onKindChange, warehouseName }: BarcodeCameraProps) {
  const theme = useTheme();
  if (!visible) return null;
  return <Modal visible animationType="slide" onRequestClose={onClose}>
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <ScannerScreen title={kind === 'Auto' ? 'Quét mã tra cứu' : kind === 'Location' ? 'Quét mã vị trí' : 'Quét mã sản phẩm'} locationHint={warehouseName}
        onScan={onScan} onClose={onClose} onCameraFailure={onFailure} />
      <SafeAreaView edges={['bottom']} style={styles.switch}><LookupKindSwitch kind={kind} onChange={onKindChange} /></SafeAreaView>
    </View>
  </Modal>;
}
const styles = StyleSheet.create({ root: { flex: 1 }, switch: { paddingHorizontal: 16, paddingBottom: 8 } });
