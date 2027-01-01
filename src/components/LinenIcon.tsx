export function LinenIcon({ avatar }: { avatar?: string | null }) {
  return (
    <img
      src={avatar || '/favicon.png'}
      alt=""
      draggable={false}
      className={avatar ? 'profile-avatar-img' : 'linen-icon'}
    />
  );
}
