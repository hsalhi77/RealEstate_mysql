import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import dotenv from "dotenv";
import validator from "validator";
import crypto from "crypto";
import { Op } from "sequelize";
import db from "../models/index.js";
import emailService from "../services/emailService.js";
import { validateEmail, isDisposableEmail } from "../utils/emailValidation.js";

const { User, Admin } = db;

dotenv.config();

const backendurl = process.env.BACKEND_URL;

const USER_REFRESH_COOKIE = 'user_refresh';

const userRefreshCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
  path: '/',
});

const issueUserSession = async (res, user, rememberMe = false) => {
  const ttlMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000;
  const refreshToken = crypto.randomBytes(48).toString('hex');
  user.userRefreshTokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
  user.userRefreshTokenExpiry = new Date(Date.now() + ttlMs);
  await user.save();

  res.cookie(USER_REFRESH_COOKIE, refreshToken, {
    ...userRefreshCookieOptions(),
    maxAge: ttlMs,
  });

  return jwt.sign({ id: user.id }, process.env.JWT_SECRET, { expiresIn: '1h' });
};

const GENERIC_LOGIN_ERROR = "Invalid email or password";
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

const isAccountLocked = (account) => account.lockUntil && account.lockUntil > Date.now();

const lockedResponse = (res, account) => {
  const minutes = Math.ceil((account.lockUntil - Date.now()) / 60000);
  return res.status(423).json({
    message: `Too many failed attempts. Account locked — try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    success: false,
  });
};

const registerFailedAttempt = async (account) => {
  account.failedLoginAttempts = (account.failedLoginAttempts || 0) + 1;
  if (account.failedLoginAttempts >= MAX_FAILED_ATTEMPTS) {
    account.lockUntil = new Date(Date.now() + LOCK_DURATION_MS);
    account.failedLoginAttempts = 0;
  }
  await account.save();
};

const clearFailedAttempts = async (account) => {
  if (account.failedLoginAttempts || account.lockUntil) {
    account.failedLoginAttempts = 0;
    account.lockUntil = null;
    await account.save();
  }
};

const login = async (req, res) => {
  try {
    const { email, password, rememberMe } = req.body;
    const Registeruser = await User.findOne({ where: { email } });
    if (!Registeruser) {
      return res.status(401).json({ message: GENERIC_LOGIN_ERROR, success: false });
    }

    if (isAccountLocked(Registeruser)) {
      return lockedResponse(res, Registeruser);
    }

    const isMatch = await bcrypt.compare(password, Registeruser.password);
    if (!isMatch) {
      await registerFailedAttempt(Registeruser);
      return res.status(401).json({ message: GENERIC_LOGIN_ERROR, success: false });
    }

    await clearFailedAttempts(Registeruser);

    const isLegacyUser = Registeruser.isEmailVerified === undefined &&
                         !Registeruser.emailVerificationToken;

    if (isLegacyUser) {
      Registeruser.isEmailVerified = true;
      await Registeruser.save();
      console.log(`[Auth] Auto-verified legacy user: ${email}`);
    }

    if (!Registeruser.isEmailVerified && !isLegacyUser) {
      if (Registeruser.emailVerificationToken) {
        return res.status(403).json({
          message: "Please verify your email before logging in. Check your inbox for the verification link.",
          success: false,
          requiresVerification: true
        });
      } else {
        const verificationToken = crypto.randomBytes(32).toString("hex");
        const hashedVerificationToken = crypto.createHash("sha256").update(verificationToken).digest("hex");

        Registeruser.emailVerificationToken = hashedVerificationToken;
        Registeruser.verificationTokenExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000);
        await Registeruser.save();

        try {
          const verificationUrl = `${process.env.WEBSITE_URL}/verify-email/${verificationToken}`;
          await emailService.sendEmailVerification(email, Registeruser.name, verificationUrl);
        } catch (emailError) {
          console.error('Failed to send verification email:', emailError);
        }

        return res.status(403).json({
          message: "We've sent a verification email to your inbox. Please verify your email to continue.",
          success: false,
          requiresVerification: true,
          emailSent: true
        });
      }
    }

    const token = await issueUserSession(res, Registeruser, rememberMe);
    return res.json({
      token,
      user: { name: Registeruser.name, email: Registeruser.email },
      success: true,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error", success: false });
  }
};

const register = async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!validator.isEmail(email)) {
      return res.json({ message: "Invalid email format", success: false });
    }

    const emailValidation = validateEmail(email);
    if (!emailValidation.valid) {
      return res.json({ message: emailValidation.reason, success: false });
    }

    const existing = await User.findOne({ where: { email } });
    if (existing) {
      return res.json({ message: "An account with this email already exists.", success: false });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const verificationToken = crypto.randomBytes(32).toString("hex");
    const hashedVerificationToken = crypto.createHash("sha256").update(verificationToken).digest("hex");

    const newUser = await User.create({
      name,
      email,
      password: hashedPassword,
      isEmailVerified: false,
      emailVerificationToken: hashedVerificationToken,
      verificationTokenExpiry: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });

    try {
      const verificationUrl = `${process.env.WEBSITE_URL}/verify-email/${verificationToken}`;
      await emailService.sendEmailVerification(email, name, verificationUrl);
    } catch (emailError) {
      console.error('Failed to send verification email:', emailError);
    }

    return res.json({
      message: "Registration successful! Please check your email to verify your account.",
      success: true,
      requiresVerification: true
    });
  } catch (error) {
    if (error.name === 'SequelizeUniqueConstraintError') {
      return res.json({ message: "An account with this email already exists.", success: false });
    }
    console.error(error);
    return res.json({ message: "Server error", success: false });
  }
};

const forgotpassword = async (req, res) => {
  try {
    const { email } = req.body;
    const user = await User.findOne({ where: { email } });
    if (!user) {
      return res.status(200).json({ message: "If an account with that email exists, a reset link has been sent.", success: true });
    }

    const resetToken = crypto.randomBytes(32).toString("hex");
    const hashedToken = crypto.createHash("sha256").update(resetToken).digest("hex");

    user.resetToken = hashedToken;
    user.resetTokenExpire = new Date(Date.now() + 10 * 60 * 1000);
    await user.save();

    const resetUrl = `${process.env.WEBSITE_URL}/reset/${resetToken}`;
    try {
      await emailService.sendPasswordResetEmail(email, resetUrl);
    } catch (emailError) {
      console.error('Failed to send password reset email:', emailError);
    }

    return res.status(200).json({ message: "If an account with that email exists, a reset link has been sent.", success: true });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server error", success: false });
  }
};

const resetpassword = async (req, res) => {
  try {
    const { token } = req.params;
    const { password } = req.body;

    const hashedToken = crypto.createHash("sha256").update(token).digest("hex");

    const user = await User.findOne({
      where: {
        resetToken: hashedToken,
        resetTokenExpire: { [Op.gt]: new Date() },
      },
    });

    if (!user) {
      return res.status(400).json({ message: "Invalid or expired token", success: false });
    }

    user.password = await bcrypt.hash(password, 12);
    user.resetToken = null;
    user.resetTokenExpire = null;
    await user.save();

    return res.status(200).json({ message: "Password reset successful", success: true });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server error", success: false });
  }
};

const ADMIN_REFRESH_COOKIE = 'admin_refresh';
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

const refreshCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
  path: '/api/users/admin',
});

const issueAdminSession = async (res, admin) => {
  const refreshToken = crypto.randomBytes(48).toString('hex');
  admin.refreshTokenHash = sha256(refreshToken);
  admin.refreshTokenExpiry = new Date(Date.now() + REFRESH_TTL_MS);
  await admin.save();

  res.cookie(ADMIN_REFRESH_COOKIE, refreshToken, {
    ...refreshCookieOptions(),
    maxAge: REFRESH_TTL_MS,
  });

  return jwt.sign({ email: admin.email }, process.env.JWT_SECRET, { expiresIn: '2h' });
};

const adminlogin = async (req, res) => {
  try {
    const { email, password } = req.body;

    const admin = await Admin.findOne({ where: { email } });
    if (!admin) {
      return res.status(401).json({ message: "Invalid credentials", success: false });
    }

    if (isAccountLocked(admin)) {
      return lockedResponse(res, admin);
    }

    const isMatch = await bcrypt.compare(password, admin.password);
    if (!isMatch) {
      await registerFailedAttempt(admin);
      return res.status(401).json({ message: "Invalid credentials", success: false });
    }

    admin.failedLoginAttempts = 0;
    admin.lockUntil = null;
    admin.lastLogin = new Date();

    const token = await issueAdminSession(res, admin);
    return res.json({ token, success: true });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server error", success: false });
  }
};

const adminRefresh = async (req, res) => {
  try {
    const raw = req.cookies?.[ADMIN_REFRESH_COOKIE];
    if (!raw) {
      return res.status(401).json({ message: "Session expired. Please login again.", success: false });
    }

    const admin = await Admin.findOne({
      where: {
        refreshTokenHash: sha256(raw),
        refreshTokenExpiry: { [Op.gt]: new Date() },
      },
    });

    if (!admin) {
      res.clearCookie(ADMIN_REFRESH_COOKIE, refreshCookieOptions());
      return res.status(401).json({ message: "Session expired. Please login again.", success: false });
    }

    const token = await issueAdminSession(res, admin);
    return res.json({ token, success: true });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server error", success: false });
  }
};

const adminLogout = async (req, res) => {
  try {
    const raw = req.cookies?.[ADMIN_REFRESH_COOKIE];
    if (raw) {
      await Admin.update(
        { refreshTokenHash: null, refreshTokenExpiry: null },
        { where: { refreshTokenHash: sha256(raw) } }
      );
    }
    res.clearCookie(ADMIN_REFRESH_COOKIE, refreshCookieOptions());
    return res.json({ message: "Logged out", success: true });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server error", success: false });
  }
};

const userRefresh = async (req, res) => {
  try {
    const raw = req.cookies?.[USER_REFRESH_COOKIE];
    if (!raw) {
      return res.status(401).json({ message: 'Session expired. Please login again.', success: false });
    }

    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    const user = await User.findOne({
      where: {
        userRefreshTokenHash: hash,
        userRefreshTokenExpiry: { [Op.gt]: new Date() },
      },
    });

    if (!user) {
      res.clearCookie(USER_REFRESH_COOKIE, userRefreshCookieOptions());
      return res.status(401).json({ message: 'Session expired. Please login again.', success: false });
    }

    const token = await issueUserSession(res, user);
    return res.json({ token, success: true });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'Server error', success: false });
  }
};

const logout = async (req, res) => {
  try {
    const raw = req.cookies?.[USER_REFRESH_COOKIE];
    if (raw) {
      const hash = crypto.createHash('sha256').update(raw).digest('hex');
      await User.update(
        { userRefreshTokenHash: null, userRefreshTokenExpiry: null },
        { where: { userRefreshTokenHash: hash } }
      );
    }
    res.clearCookie(USER_REFRESH_COOKIE, userRefreshCookieOptions());
    return res.json({ message: 'Logged out', success: true });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'Server error', success: false });
  }
};

const verifyEmail = async (req, res) => {
  try {
    const { token } = req.params;

    const hashedToken = crypto.createHash("sha256").update(token).digest("hex");

    const user = await User.findOne({
      where: {
        emailVerificationToken: hashedToken,
        verificationTokenExpiry: { [Op.gt]: new Date() },
      },
    });

    if (!user) {
      return res.status(400).json({
        message: "Invalid or expired verification link. Please register again or contact support.",
        success: false
      });
    }

    user.isEmailVerified = true;
    user.emailVerificationToken = null;
    user.verificationTokenExpiry = null;
    await user.save();

    try {
      await emailService.sendWelcomeEmail(user.email, user.name);
    } catch (emailError) {
      console.error('Failed to send welcome email:', emailError);
    }

    const authToken = await issueUserSession(res, user, true);

    return res.status(200).json({
      message: "Email verified successfully! You can now log in.",
      success: true,
      token: authToken,
      user: { name: user.name, email: user.email }
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server error", success: false });
  }
};

const getname = async (req, res) => {
  try {
    const user = await User.findByPk(req.user.id, {
      attributes: { exclude: ['password', 'refreshToken', 'userRefreshTokenHash', 'emailVerificationToken', 'resetToken'] },
    });
    return res.json(user);
  }
  catch (error) {
    console.error(error);
    return res.json({ message: "Server error", success: false });
  }
};

const updateProfile = async (req, res) => {
  try {
    const { name, currentPassword, newPassword } = req.body;
    const user = await User.findByPk(req.user.id);
    if (!user) return res.status(404).json({ message: "User not found", success: false });

    if (name !== undefined) {
      const trimmed = name.trim();
      if (!trimmed) return res.status(400).json({ message: "Name cannot be empty", success: false });
      user.name = trimmed;
    }

    if (newPassword) {
      if (!currentPassword) {
        return res.status(400).json({ message: "Current password is required to change your password", success: false });
      }
      const isMatch = await bcrypt.compare(currentPassword, user.password);
      if (!isMatch) {
        return res.status(400).json({ message: "Current password is incorrect", success: false });
      }
      if (newPassword.length < 8) {
        return res.status(400).json({ message: "New password must be at least 8 characters", success: false });
      }
      user.password = await bcrypt.hash(newPassword, 12);
    }

    await user.save();
    return res.json({
      message: "Profile updated successfully",
      success: true,
      user: { name: user.name, email: user.email },
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server error", success: false });
  }
};

const resendVerification = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ message: 'Email is required', success: false });
    }

    const user = await User.findOne({ where: { email: email.toLowerCase().trim() } });

    if (!user || user.isEmailVerified) {
      return res.status(200).json({ message: 'If this account exists and is unverified, a new link has been sent.', success: true });
    }

    const verificationToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = crypto.createHash('sha256').update(verificationToken).digest('hex');

    user.emailVerificationToken = hashedToken;
    user.verificationTokenExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await user.save();

    try {
      const verificationUrl = `${process.env.WEBSITE_URL}/verify-email/${verificationToken}`;
      await emailService.sendEmailVerification(email, user.name, verificationUrl);
    } catch (emailError) {
      console.error('Failed to resend verification email:', emailError);
    }

    return res.status(200).json({ message: 'If this account exists and is unverified, a new link has been sent.', success: true });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'Server error', success: false });
  }
};

export { login, register, forgotpassword, resetpassword, adminlogin, adminRefresh, adminLogout, logout, userRefresh, getname, verifyEmail, updateProfile, resendVerification };
