// Face enrollment, consent and attempt-review messages (zh fallback; other
// locales use hr.api.text.* catalogue keys).
export const faceErrors: Record<string, string> = {
  'Update the app before starting a face clock-in.':
    '请更新应用后再进行人脸上班打卡。',
  'Only face enrollment can be performed for another employee.':
    '只能为其他员工代为登记人脸，不能代为打卡。',
  'This employee already has a face reference. Choose re-capture to replace it.':
    '该员工已有人脸档案，如需更换请选择“重新采集”。',
  'Too many failed face attempts. Ask HR to review them before trying again.':
    '人脸验证失败次数过多，请先由人事复核后再试。',
  'This photo was already submitted. Take a new live photo.':
    '这张照片已提交过，请现场重新拍摄。',
  'Confirm that the worker received the face notice and agreed before enrolling.':
    '登记前请确认已向员工说明人脸告知内容并取得同意。',
  'The face notice changed. Show the current notice to the worker and try again.':
    '人脸告知内容已更新，请向员工出示最新告知后重试。',
  'A different HR reviewer must approve a face you captured.':
    '你采集的人脸须由另一位人事审核通过。',
  'Face attempt was not found.': '找不到该人脸验证记录。',
  'Another HR reviewer must review your own face attempts.':
    '本人的人脸验证记录须由另一位人事复核。',
  'Face attempt changed. Refresh before retrying.':
    '人脸验证记录已更新，请刷新后重试。',
};
