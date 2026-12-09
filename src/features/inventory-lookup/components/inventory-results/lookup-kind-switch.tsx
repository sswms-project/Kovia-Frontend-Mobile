import { MapPin, Package, ScanLine } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { FontFamily, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { LookupInput } from '../../inventory-lookup.schema';

interface LookupKindSwitchProps {
  readonly kind: LookupInput['kind'];
  readonly onChange: (kind: LookupInput['kind']) => void;
  readonly disabled?: boolean;
}
export function LookupKindSwitch({ kind, onChange, disabled = false }: LookupKindSwitchProps) {
  const theme = useTheme();
  return <View accessibilityRole="radiogroup" accessibilityLabel="Loại mã tra cứu" style={[styles.row, { backgroundColor: theme.muted }]}>
    {(['Auto', 'Product', 'Location'] as const).map(value => {
      const selected = kind === value;
      const Icon = value === 'Auto' ? ScanLine : value === 'Product' ? Package : MapPin;
      const color = selected ? theme.onPrimary : theme.textSecondary;
      return <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled }}
        accessibilityLabel={value === 'Auto' ? 'Tự nhận diện mã' : value === 'Product' ? 'Mã sản phẩm' : 'Mã vị trí'} disabled={disabled} onPress={() => onChange(value)}
        style={[styles.option, selected && { backgroundColor: theme.primary }, disabled && styles.disabled]}>
        <Icon size={18} color={color} /><Text style={[styles.label, { color }]}>{value === 'Auto' ? 'Tự động' : value === 'Product' ? 'Sản phẩm' : 'Vị trí'}</Text>
      </Pressable>;
    })}
  </View>;
}
const styles = StyleSheet.create({ row: { flexDirection: 'row', padding: 4, gap: 4, borderRadius: Radius.lg },
  option: { flex: 1, minHeight: 44, padding: 8, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center', gap: 4 },
  label: { fontFamily: FontFamily.semibold, fontSize: 14, lineHeight: 20, flexShrink: 1 }, disabled: { opacity: 0.5 } });
