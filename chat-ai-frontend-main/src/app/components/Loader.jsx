export default function Loader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-blue-50 opacity-80 shadow-xl rounded-xl">
      <div className="spinner relative w-[50.4px] h-[50.4px] animate-spinner transform-style-preserve-3d">
        <div className="face"></div>
        <div className="face"></div>
        <div className="face"></div>
        <div className="face"></div>
        <div className="face"></div>
        <div className="face"></div>
      </div>
    </div>
  );
}
