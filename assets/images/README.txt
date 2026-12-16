MotoGuard brand assets

- icon.png: 1024x1024 full app icon with #0C1A33 background (Expo icon).
- adaptive-icon.png: 1024x1024 transparent Android adaptive foreground.
  Set Android adaptiveIcon.backgroundColor to #0C1A33.
- login-logo.png: 1024x1024 logo on #0C1A33 background for login/register.
- Mark.svg: original supplied vector logo.

Suggested Expo config:
{
  "expo": {
    "icon": "./assets/images/icon.png",
    "android": {
      "adaptiveIcon": {
        "foregroundImage": "./assets/images/adaptive-icon.png",
        "backgroundColor": "#0C1A33"
      }
    },
    "ios": {
      "icon": "./assets/images/icon.png"
    }
  }
}

Copy the files into the project at the paths above. Do not replace the existing
app.json blindly; merge these keys into its existing expo configuration.
