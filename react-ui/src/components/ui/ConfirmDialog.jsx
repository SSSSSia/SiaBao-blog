import { useId } from 'react'
import { useModalDialog } from '../../hooks/useModalDialog'

export function ConfirmModal({
  title = '确认操作', message, onConfirm, onCancel, confirmText = '离开', cancelText = '留在此页',
}) {
  const id = useId()
  const { dialogProps, dismiss, closeWith } = useModalDialog(onCancel, '.navigation-block-actions button')
  return (
    <dialog {...dialogProps} className="motion-dialog navigation-block-content"
      aria-labelledby={id} aria-describedby={id + '-message'}>
      <h3 id={id}>{title}</h3>
      <p id={id + '-message'}>{message}</p>
      <div className="navigation-block-actions">
        <button type="button" className="btn" onClick={dismiss}>{cancelText}</button>
        <button type="button" className="btn btn-primary" onClick={() => closeWith(onConfirm)}>
          {confirmText}
        </button>
      </div>
    </dialog>
  )
}

export default ConfirmModal
