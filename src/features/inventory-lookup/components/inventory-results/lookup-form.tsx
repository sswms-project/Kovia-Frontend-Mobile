import { Controller, type UseFormReturn } from 'react-hook-form';
import { useState } from 'react';
import { Pencil, ScanLine } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { FontFamily, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import type { LookupInput } from '../../inventory-lookup.schema';
import { LookupKindSwitch } from './lookup-kind-switch';

interface LookupFormProps {
  readonly form: UseFormReturn<LookupInput>;
  readonly busy: boolean;
  readonly onSearch: () => void;
  readonly onCamera: () => void;
  readonly onClear: () => void;
  readonly lastCode?: string;
}
export function LookupForm({ form, busy, onSearch, onCamera, onClear, lastCode }: LookupFormProps) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState(false);
  const kindSwitch = <Controller control={form.control} name="kind" render={({ field }) =>
    <LookupKindSwitch kind={field.value} onChange={field.onChange} disabled={busy} />} />;
  if (lastCode && !expanded) return <View style={styles.root}>{kindSwitch}<View style={styles.compact}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Sửa mã tra cứu ${lastCode}`} disabled={busy}
      onPress={() => setExpanded(true)} style={[styles.code, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View style={styles.codeText}>
        <Text style={[styles.hint, { color: theme.textSecondary }]}>Mã đã tra</Text>
        <Text numberOfLines={1} style={[styles.text, { color: theme.text }]}>{lastCode}</Text>
      </View>
      <Pencil size={18} color={theme.textSecondary} />
    </Pressable>
    <Button label="Quét lại" onPress={onCamera} disabled={busy} renderIcon={color => <ScanLine size={18} color={color} />} />
  </View></View>;
  return <View style={styles.root}>
    {kindSwitch}
    <Controller control={form.control} name="code" render={({ field, fieldState }) => <View style={styles.field}>
      <Text style={[styles.text, { color: theme.text }]}>SKU, mã vạch hoặc mã vị trí đầy đủ</Text>
      <TextInput accessibilityLabel="Mã cần tra cứu" placeholder="Nhập hoặc quét mã" value={field.value}
        onChangeText={field.onChange} onBlur={field.onBlur} autoCapitalize="none" autoCorrect={false}
        returnKeyType="search" editable={!busy} onSubmitEditing={onSearch} maxLength={513}
        placeholderTextColor={theme.textSecondary} style={[styles.input, { borderColor: theme.border,
          color: theme.text, backgroundColor: theme.card }]} />
      {fieldState.error && <Text accessibilityRole="alert" style={[styles.text, { color: theme.error }]}>{fieldState.error.message}</Text>}
    </View>} />
    <Button label="Tra mã chính xác" loading={busy} onPress={onSearch} />
    <View style={styles.row}>
      <Button label="Quét camera" variant="outline" disabled={busy} onPress={onCamera} />
      <Button label="Xem toàn bộ tồn" variant="ghost" disabled={busy} onPress={onClear} />
      {lastCode && <Button label="Thu gọn" variant="ghost" onPress={() => setExpanded(false)} />}
    </View>
  </View>;
}
const styles = StyleSheet.create({
  root: { gap: 12 }, row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, field: { gap: 6 },
  compact: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 8 },
  code: { flexGrow: 1, flexShrink: 1, flexBasis: 160, minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1, borderRadius: Radius.md, paddingHorizontal: 12, paddingVertical: 8 },
  codeText: { flex: 1 }, hint: { fontFamily: FontFamily.regular, fontSize: 11, lineHeight: 16 },
  text: { fontFamily: FontFamily.regular, fontSize: 14, lineHeight: 21 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: Radius.md, paddingHorizontal: 12,
    paddingVertical: 10, fontFamily: FontFamily.regular, fontSize: 16 },
});
