import React from "react";
import { BrowserRouter as Router } from "react-router-dom";
import DrawerNavigation from "./components/drawer";

import LoginScreen from "./screens/authScreens/login";
import { Toaster } from "react-hot-toast";

function App() {
  const isAuthenticated = localStorage.getItem("authToken") !== null;
  return (
    <Router basename="/">
      <div
        style={{ display: "flex", flexDirection: "column", minHeight: "100vh" }}
      >
        <Toaster />
        {!isAuthenticated ? <LoginScreen /> : <DrawerNavigation />}
      </div>
    </Router>
  );
}

export default App;
