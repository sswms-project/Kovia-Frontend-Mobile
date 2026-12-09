import { Text, View } from 'react-native';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { useTheme } from '@/hooks/use-theme';
import type { useFormDraft } from '@/hooks/use-form-draft';

interface Props {
  readonly state: Pick<ReturnType<typeof useFormDraft>, 'recovery' | 'retryRecovery' | 'savedAt' | 'storageError' | 'manageStorage'>;
  readonly disabled?: boolean;
  readonly onReconcile?: () => void;
}
export function FormDraftStatus({ state, disabled, onReconcile }: Props) {
  const theme = useTheme();
  const recovery = state.recovery;
  return <View>
    {recovery.status !== 'ready' && <AlertBanner title={recovery.status === 'pending' ? 'Cần kiểm tra thao tác trước' : 'Nội dung nhập dở'} description={recovery.message}>
      {recovery.status === 'pending' && onReconcile && <Button label="Đối soát thao tác trước" variant="outline" disabled={disabled} onPress={onReconcile} />}
      {(recovery.status === 'error'  || recovery.status === 'choice') && <Button label="Kiểm tra lại bản lưu" variant="outline" disabled={disabled} onPress={state.retryRecovery} />}
    </AlertBanner>}
    {state.storageError ? <AlertBanner title="Chưa lưu được trên thiết bị" description={state.storageError}>
      <Button label="Quản lý bản lưu" variant="outline" disabled={disabled} onPress={state.manageStorage} />
    </AlertBanner>
      : state.savedAt ? <Text accessibilityLiveRegion="polite" style={{ color: theme.textSecondary }}>
        Đã lưu trên thiết bị · {new Date(state.savedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
      </Text> : null}
  </View>;
}
