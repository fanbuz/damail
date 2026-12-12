import { MemberIdentities, useMemberIdentities } from '../../components/SsoIdentities';
import { MoreOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Form, Input, Modal, Select, Table, Tag, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { ApiError, createUser, deleteUser, listUsers, resetUserPassword, setUserBreakGlass, updateUser, type AdminUser, type UserRole } from '../../api';
import { SettingsPage } from '../../components/SettingsPage';
import { TableFill } from '../../components/TableFill';
import { t } from '../../i18n';
import { fullDate } from '../../lib/format';

const USERS_KEY = ['admin-users'];
const userActions = ['role', 'status', 'password', 'delete', 'protection'] as const;
type UserAction = (typeof userActions)[number];
type Action = { kind: 'create' } | { kind: UserAction; user: AdminUser };
type FormValues = { username: string; password: string; role: UserRole; confirmation: string; currentPassword: string };

function actionError(error: unknown, kind: Action['kind']) {
  if (error instanceof ApiError) {
    if (error.code === 'break_glass_protected') return t.members.breakGlassProtected;
    if (error.code === 'break_glass_self_required') return t.members.breakGlassSelfRequired;
    if (error.code === 'break_glass_admin_required') return t.members.breakGlassAdminRequired;
    if (error.code === 'break_glass_password_required') return t.members.breakGlassPasswordRequired;
    if (error.code === 'last_admin') return t.members.lastAdmin;
    if (error.code === 'cannot_modify_self') return t.members.cannotModifySelf;
    if (error.code === 'password_login_disabled') return t.members.passwordLoginDisabled;
    if (kind === 'create' && error.status === 409) return t.members.usernameTaken;
  }
  return error instanceof Error ? error.message : t.common.operationFailed;
}

function MemberDialog({ action, close }: { action: Action; close: () => void }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<FormValues>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const confirmation = Form.useWatch('confirmation', form);
  const role = Form.useWatch('role', form);
  const user = action.kind === 'create' ? null : action.user;
  const m = t.members;
  const c = t.common;
  const title = action.kind === 'create'
    ? m.add
    : {
        role: m.changeRoleFor(action.user.username),
        status: m.confirmStatus(action.user.username, action.user.disabled),
        password: m.resetPasswordFor(action.user.username),
        delete: m.deleteTitle(action.user.username),
        protection: action.user.breakGlass ? m.unprotect : m.protect,
      }[action.kind];
  const statusAction = user?.disabled ? c.enable : c.disable;

  const submit = async (values: FormValues) => {
    if (saving) return;
    setSaving(true);
    setError(undefined);
    try {
      switch (action.kind) {
        case 'create':
          await createUser({ username: values.username.trim(), password: values.password, role: values.role });
          break;
        case 'role':
          await updateUser(action.user.id, { role: values.role });
          break;
        case 'status':
          await updateUser(action.user.id, { disabled: !action.user.disabled });
          break;
        case 'password':
          await resetUserPassword(action.user.id, values.password);
          break;
        case 'protection':
          await setUserBreakGlass(action.user.id, !action.user.breakGlass, values.currentPassword);
          break;
        case 'delete':
          if (values.confirmation !== action.user.username) return;
          await deleteUser(action.user.id);
          break;
      }
      message.success(action.kind === 'delete' ? c.deleted : c.saved);
      await Promise.all([
        qc.invalidateQueries({ queryKey: USERS_KEY }),
        qc.invalidateQueries({ queryKey: ['auth'] }),
      ]);
      close();
    } catch (e) {
      setError(actionError(e, action.kind));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={title}
      onOk={() => form.submit()}
      onCancel={() => { if (!saving) close(); }}
      confirmLoading={saving}
      cancelButtonProps={{ disabled: saving }}
      okText={action.kind === 'delete' ? c.delete : action.kind === 'status' ? statusAction : action.kind === 'password' ? m.resetPassword : c.save}
      okButtonProps={{
        danger: action.kind === 'delete',
        disabled: (action.kind === 'delete' && confirmation !== user?.username) ||
          (action.kind === 'role' && role === user?.role),
      }}
    >
      <Form
        form={form}
        layout="vertical"
        style={{ marginTop: 16 }}
        initialValues={{ role: user?.role ?? 'member' }}
        onFinish={submit}
        disabled={saving}
      >
        {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
        {action.kind === 'create' && (
          <Form.Item name="username" label={m.username} rules={[{ required: true, whitespace: true, message: m.usernameRequired }]}>
            <Input autoComplete="off" />
          </Form.Item>
        )}
        {action.kind === 'protection' && <>
          <Typography.Paragraph>{user?.breakGlass ? m.unprotectWarning : m.protectWarning}</Typography.Paragraph>
          <Form.Item name="currentPassword" label={t.auth.currentPassword} rules={[{ required: true, message: t.auth.passwordRequired }, { max: 200 }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
        </>}
        {action.kind === 'password' && <Alert type="warning" showIcon title={m.resetPasswordWarning} style={{ marginBottom: 16 }} />}
        {(action.kind === 'create' || action.kind === 'password') && (
          <Form.Item
            name="password"
            label={action.kind === 'create' ? m.initialPassword : t.auth.temporaryPassword}
            rules={[{ required: true, message: t.auth.passwordRequired }, { min: 8, message: t.auth.passwordMin }, { max: 200 }]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        )}
        {(action.kind === 'create' || action.kind === 'role') && (
          <Form.Item name="role" label={m.role}>
            <Select options={[
              { value: 'member', label: m.roles.member },
              { value: 'admin', label: m.roles.admin },
            ]} />
          </Form.Item>
        )}
        {action.kind === 'status' && !action.user.disabled && <Typography.Paragraph>{m.disableWarning}</Typography.Paragraph>}
        {action.kind === 'delete' && (
          <>
            <Alert type="warning" showIcon title={m.deleteWarning} style={{ marginBottom: 16 }} />
            <Form.Item
              name="confirmation"
              label={m.confirmUsername(action.user.username)}
              rules={[{ validator: (_, value) => value === action.user.username ? Promise.resolve() : Promise.reject(new Error(m.usernameMismatch)) }]}
            >
              <Input autoComplete="off" spellCheck={false} />
            </Form.Item>
          </>
        )}
      </Form>
    </Modal>
  );
}

export function MembersPage({ currentUserId }: { currentUserId: number }) {
  const users = useQuery({ queryKey: USERS_KEY, queryFn: listUsers });
  const [action, setAction] = useState<Action | null>(null);
  const identities = useMemberIdentities();
  const m = t.members;
  const c = t.common;

  return (
    <SettingsPage
      fill
      title={m.title}
      description={m.description}
      extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => setAction({ kind: 'create' })}>{m.add}</Button>}
    >
      {users.isError && (
        <Alert
          type="error"
          showIcon
          title={users.error.message}
          style={{ marginBottom: 12 }}
          action={<Button size="small" loading={users.isFetching} onClick={() => void users.refetch()}>{c.retry}</Button>}
        />
      )}
      <TableFill>
        {(y) => (
          <Table<AdminUser>
            rowKey="id"
            bordered
            loading={users.isPending}
            dataSource={users.data?.items}
            pagination={false}
            scroll={{ x: 760, y }}
            locale={{ emptyText: m.empty }}
            columns={[
              { title: m.username, ellipsis: true, render: (_, user) => <>{user.username} {user.breakGlass && <Tooltip title={m.breakGlassDescription}><Tag color="orange">{m.breakGlass}</Tag></Tooltip>}</> },
              { title: m.role, width: 140, render: (_, user) => m.roles[user.role] },
              ...(identities.enabled ? [{ title: t.sso.identities, width: 260, render: (_: unknown, user: AdminUser) => <MemberIdentities protectedAccount={user.breakGlass} userId={user.id} identities={identities.items.filter((i) => i.userId === user.id)} /> }] : []),
              {
                title: m.status,
                width: 110,
                render: (_, user) => <Tag color={user.disabled ? undefined : 'success'}>{user.disabled ? c.disabled : c.enabled}</Tag>,
              },
              { title: m.accountCount, dataIndex: 'accountCount', width: 100, align: 'right' },
              { title: m.createdAt, width: 190, render: (_, user) => fullDate(user.createdAt) },
              {
                title: m.actions,
                width: 125,
                render: (_, user) => <>
                  {user.id === currentUserId && <Typography.Text type="secondary">{m.self}</Typography.Text>}
                  <Dropdown
                    trigger={['click']}
                    menu={{
                      items: [
                        ...(user.id === currentUserId ? [] : [
                          { key: 'role', label: m.changeRole },
                          { key: 'status', label: user.disabled ? c.enable : c.disable },
                          ...(user.canResetPassword === false ? [] : [{ key: 'password', label: m.resetPassword }]),
                          { key: 'delete', label: c.delete, danger: true },
                        ].map((item) => ({ ...item, disabled: user.breakGlass, label: <span title={user.breakGlass ? m.breakGlassProtected : undefined}>{item.label}</span> }))),
                        ...(user.id === currentUserId && user.role === 'admin' ? [{ key: 'protection',
                          label: user.breakGlass ? m.unprotect : m.protect,
                        }] : []),
                      ],
                      onClick: ({ key }) => {
                        const kind = userActions.find((item) => item === key);
                        if (kind) setAction({ kind, user });
                      },
                    }}
                  >
                    <Button type="text" icon={<MoreOutlined />} aria-label={m.manage(user.username)} />
                  </Dropdown>
                </>,
              },
            ]}
          />
        )}
      </TableFill>
      {action && <MemberDialog action={action} close={() => setAction(null)} />}
    </SettingsPage>
  );
}
