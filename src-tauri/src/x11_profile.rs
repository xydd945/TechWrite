//! Validated options for the bundled Windows display. No free-form arguments
//! come from the profile. A custom executable has its own argument contract.
use serde::{Deserialize, Serialize};
use std::ffi::OsString;

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Mode {
    #[default]
    Multi,
    Window,
    Fullscreen,
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Clipboard {
    #[default]
    Shared,
    Explicit,
    Off,
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Graphics {
    #[default]
    Auto,
    Wgl,
    Software,
    Off,
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
pub struct Profile {
    mode: Mode,
    clipboard: Clipboard,
    graphics: Graphics,
    pub offset: u16,
    monitor: u8,
    dpi: u16,
    width: u16,
    height: u16,
    keyboard: Keyboard,
    #[serde(rename = "requireXi2")]
    pub require_xi2: bool,
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Keyboard {
    #[default]
    Auto,
    Us,
    Gb,
    De,
    Fr,
    Jp,
}

impl Profile {
    pub fn validate(self) -> Result<Self, String> {
        if self.offset > 99 || self.monitor > 16 {
            return Err("显示号应为 0–99，屏幕编号应为 0–16".into());
        }
        if self.dpi != 0 && !(72..=384).contains(&self.dpi) {
            return Err("DPI 应为自动或 72–384".into());
        }
        if (self.width, self.height) != (0, 0)
            && (!(640..=8192).contains(&self.width) || !(480..=8192).contains(&self.height))
        {
            return Err("桌面宽度应为 640–8192，高度应为 480–8192".into());
        }
        Ok(self)
    }

    pub fn ports(self) -> std::ops::RangeInclusive<u16> {
        (super::X_PORT + self.offset)..=(super::X_PORT_MAX + self.offset)
    }

    pub fn attempts(self) -> &'static [bool] {
        match self.graphics {
            Graphics::Auto => &[false, true],
            Graphics::Wgl => &[false],
            Graphics::Software | Graphics::Off => &[true],
        }
    }

    // Never silently restore clipboard access, change window mode or lose
    // a requested input capability when switching to the legacy server.
    pub fn legacy_ok(self) -> bool {
        Self { offset: 0, ..self } == Self::default()
    }

    pub fn options(self, software: bool) -> Vec<OsString> {
        let mut out = Vec::<OsString>::new();
        let mut push = |s: &str| out.push(s.into());
        // Keep keyboard, font and rendering state between sequential clients.
        push("-noreset");
        if self.mode != Mode::Multi || self.monitor > 0 {
            let mut screen = String::new();
            if self.mode == Mode::Window {
                screen = if self.width == 0 {
                    "1280x800".to_owned()
                } else {
                    format!("{}x{}", self.width, self.height)
                };
            }
            if self.monitor > 0 {
                screen.push_str(&format!("@{}", self.monitor));
            }
            push("-screen");
            push("0");
            if !screen.is_empty() {
                push(&screen);
            }
        }
        match self.mode {
            Mode::Multi => {
                push("-multiwindow");
                if self.monitor == 0 {
                    push("-multiplemonitors");
                }
            }
            Mode::Fullscreen => push("-fullscreen"),
            Mode::Window => push("-resize"),
        }
        if self.dpi > 0 {
            push("-dpi");
            push(&self.dpi.to_string());
        }
        match self.clipboard {
            Clipboard::Off => push("-noclipboard"),
            Clipboard::Explicit => {
                push("-clipboard");
                push("-noprimary");
            }
            Clipboard::Shared => push("-clipboard"),
        }
        if self.keyboard != Keyboard::Auto {
            push("-xkblayout");
            push(match self.keyboard {
                Keyboard::Gb => "gb",
                Keyboard::De => "de",
                Keyboard::Fr => "fr",
                Keyboard::Jp => "jp",
                _ => "us",
            });
        }
        if software {
            push("-nowgl");
        } else if self.graphics == Graphics::Wgl {
            push("-wgl");
        }
        if self.graphics == Graphics::Off {
            push("-extension");
            push("GLX");
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_enum_and_range_before_any_restart() {
        for body in [
            r#"{"offset":100}"#,
            r#"{"dpi":400}"#,
            r#"{"width":700}"#,
            r#"{"monitor":17}"#,
            r#"{"keyboard":"-ac"}"#,
            r#"{"mode":"invalid"}"#,
        ] {
            assert!(serde_json::from_str::<Profile>(body)
                .map_err(|e| e.to_string())
                .and_then(Profile::validate)
                .is_err());
        }
        let p: Profile = serde_json::from_str(r#"{"offset":36,"mode":"window","monitor":2,"keyboard":"us","clipboard":"explicit","requireXi2":true,"graphics":"software"}"#).unwrap();
        assert_eq!(p.validate().unwrap().ports(), 6036..=6055);
        assert_eq!(p.attempts(), &[true]);
        let args = p.options(true);
        for expected in ["1280x800@2", "-noprimary", "-nowgl", "us"] {
            assert!(args.iter().any(|arg| arg == expected));
        }
        assert!(!args.iter().any(|arg| arg == "-multiwindow"));
        assert!(!p.legacy_ok());
    }
    #[test]
    fn restricted_profiles_cannot_fall_back_to_a_different_policy() {
        let base = Profile::default();
        assert!(base.legacy_ok());
        assert_eq!(base.ports(), 6000..=6019);
        assert_eq!(base.attempts(), &[false, true]);
        for p in [
            Profile {
                require_xi2: true,
                ..base
            },
            Profile {
                clipboard: Clipboard::Off,
                ..base
            },
            Profile {
                mode: Mode::Fullscreen,
                ..base
            },
            Profile {
                graphics: Graphics::Off,
                ..base
            },
        ] {
            assert!(!p.legacy_ok());
            assert!(!p.options(true).iter().any(|a| a == "-ac"));
        }
    }
}
