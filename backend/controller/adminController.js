import db from "../models/index.js";
import sequelize from "../config/sequelize.js";
import { Op } from "sequelize";
import emailService from "../services/emailService.js";
import { getEmailTemplate, getListingApprovedTemplate, getListingRejectedTemplate } from "../email.js";
import { logAdminActivity } from "../utils/activityLogger.js";
import createCsvWriter from 'csv-writer';
import fs from 'fs';

const { Stat: Stats, Property, Appointment, User, AdminActivityLog } = db;

const formatRecentProperties = (properties) => {
  return properties.map((property) => ({
    type: "property",
    description: `New property listed: ${property.title}`,
    timestamp: property.createdAt,
  }));
};

const formatRecentAppointments = (appointments) => {
  return appointments.map((appointment) => ({
    type: "appointment",
    description:
      appointment.user && appointment.property
        ? `${appointment.user.name} scheduled viewing for ${appointment.property.title}`
        : "Appointment scheduled (details unavailable)",
    timestamp: appointment.createdAt,
  }));
};

export const getAdminStats = async (req, res) => {
  try {
    const [
      totalProperties,
      activeListings,
      totalUsers,
      pendingAppointments,
      recentActivity,
      viewsData,
    ] = await Promise.all([
      Property.count().catch(() => 0),
      Property.count({ where: { status: "active" } }).catch(() => 0),
      User.count().catch(() => 0),
      Appointment.count({ where: { status: "pending" } }).catch(() => 0),
      getRecentActivity().catch(() => []),
      getViewsData().catch(() => ({ labels: [], datasets: [] })),
    ]);

    res.json({
      success: true,
      stats: {
        totalProperties,
        activeListings,
        totalUsers,
        pendingAppointments,
        recentActivity,
        viewsData,
      },
    });
  } catch (error) {
    console.error("Admin stats error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching admin statistics",
    });
  }
};

const getRecentActivity = async () => {
  try {
    const recentProperties = await Property.findAll({
      attributes: ["title", "createdAt"],
      order: [["createdAt", "DESC"]],
      limit: 5,
    });

    const recentAppointments = await Appointment.findAll({
      include: [
        { model: Property, as: "property", attributes: ["title"] },
        { model: User, as: "user", attributes: ["name"] },
      ],
      order: [["createdAt", "DESC"]],
      limit: 5,
    });

    const validAppointments = recentAppointments.filter(
      (appointment) => appointment.user && appointment.property
    );

    return [
      ...formatRecentProperties(recentProperties),
      ...formatRecentAppointments(validAppointments),
    ].sort((a, b) => b.timestamp - a.timestamp);
  } catch (error) {
    console.error("Error getting recent activity:", error);
    return [];
  }
};

const getViewsData = async () => {
  try {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const stats = await sequelize.query(
      `SELECT DATE_FORMAT(timestamp, '%Y-%m-%d') AS date, COUNT(*) AS count
       FROM stats
       WHERE endpoint LIKE ? AND method = ? AND timestamp >= ?
       GROUP BY DATE_FORMAT(timestamp, '%Y-%m-%d')
       ORDER BY date ASC`,
      {
        type: sequelize.QueryTypes.SELECT,
        replacements: ["/api/products/single/%", "GET", thirtyDaysAgo],
      }
    );

    const labels = [];
    const data = [];
    for (let i = 30; i >= 0; i--) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      const dateString = date.toISOString().split("T")[0];
      labels.push(dateString);

      const stat = stats.find((s) => s.date === dateString);
      data.push(stat ? stat.count : 0);
    }

    return {
      labels,
      datasets: [
        {
          label: "Property Views",
          data,
          borderColor: "rgb(75, 192, 192)",
          backgroundColor: "rgba(75, 192, 192, 0.2)",
          tension: 0.4,
          fill: true,
        },
      ],
    };
  } catch (error) {
    console.error("Error generating chart data:", error);
    return {
      labels: [],
      datasets: [
        {
          label: "Property Views",
          data: [],
          borderColor: "rgb(75, 192, 192)",
          backgroundColor: "rgba(75, 192, 192, 0.2)",
          tension: 0.4,
          fill: true,
        },
      ],
    };
  }
};

export const getAllAppointments = async (req, res) => {
  try {
    const appointments = await Appointment.findAll({
      include: [
        { model: Property, as: "property", attributes: ["title", "location"] },
        { model: User, as: "user", attributes: ["name", "email"] },
      ],
      order: [["createdAt", "DESC"]],
    });

    res.json({
      success: true,
      appointments,
    });
  } catch (error) {
    console.error("Error fetching appointments:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching appointments",
    });
  }
};

export const updateAppointmentStatus = async (req, res) => {
  try {
    const { appointmentId, status } = req.body;

    await Appointment.update(
      { status },
      { where: { id: appointmentId } }
    );

    const appointment = await Appointment.findByPk(appointmentId, {
      include: [
        { model: Property, as: "property" },
        { model: User, as: "user" },
      ],
    });

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message: "Appointment not found",
      });
    }

    const recipientEmail = appointment.user?.email || appointment.guestInfo?.email;
    if (recipientEmail) {
      try {
        await emailService.sendAppointmentStatusUpdate(recipientEmail, appointment, status);
      } catch (emailError) {
        console.error('Failed to send appointment status email:', emailError);
      }
    }

    res.json({
      success: true,
      message: `Appointment ${status} successfully`,
      appointment,
    });
  } catch (error) {
    console.error("Error updating appointment:", error);
    res.status(500).json({
      success: false,
      message: "Error updating appointment",
    });
  }
};

export const getPendingListings = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 15;
    const offset = (page - 1) * limit;

    const where = { status: "pending" };

    const totalProperties = await Property.count({ where });
    const totalPages = Math.ceil(totalProperties / limit);

    const properties = await Property.findAll({
      where,
      include: [
        { model: User, as: "postedBy", attributes: ["name", "email"] },
      ],
      order: [["createdAt", "ASC"]],
      limit,
      offset,
    });

    res.json({
      success: true,
      properties,
      pagination: {
        currentPage: page,
        totalPages,
        totalProperties,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
        limit,
      },
    });
  } catch (error) {
    console.error("Error fetching pending listings:", error);
    res.status(500).json({ success: false, message: "Error fetching pending listings" });
  }
};

export const approveListing = async (req, res) => {
  try {
    const property = await Property.findByPk(req.params.id, {
      include: [{ model: User, as: "postedBy", attributes: ["name", "email"] }],
    });

    if (!property) {
      return res.status(404).json({ success: false, message: "Listing not found" });
    }

    property.status = "active";
    property.rejectionReason = "";
    await property.save();

    if (property.postedBy?.email) {
      try {
        await emailService.sendListingApproved(
          property.postedBy.email,
          property.title,
          property._id.toString()
        );
      } catch (mailErr) {
        console.error("Approval email failed (non-fatal):", mailErr.message);
      }
    }

    res.json({ success: true, message: "Listing approved", property });
  } catch (error) {
    console.error("Error approving listing:", error);
    res.status(500).json({ success: false, message: "Error approving listing" });
  }
};

export const rejectListing = async (req, res) => {
  try {
    const { reason } = req.body;

    if (!reason || !reason.trim()) {
      return res.status(400).json({ success: false, message: "Rejection reason is required" });
    }

    const property = await Property.findByPk(req.params.id, {
      include: [{ model: User, as: "postedBy", attributes: ["name", "email"] }],
    });

    if (!property) {
      return res.status(404).json({ success: false, message: "Listing not found" });
    }

    property.status = "rejected";
    property.rejectionReason = reason.trim();
    await property.save();

    if (property.postedBy?.email) {
      try {
        await emailService.sendListingRejected(
          property.postedBy.email,
          property.title,
          reason.trim()
        );
      } catch (mailErr) {
        console.error("Rejection email failed (non-fatal):", mailErr.message);
      }
    }

    res.json({ success: true, message: "Listing rejected", property });
  } catch (error) {
    console.error("Error rejecting listing:", error);
    res.status(500).json({ success: false, message: "Error rejecting listing" });
  }
};

export const getAllUsers = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 15;
    const offset = (page - 1) * limit;
    const status = req.query.status;
    const search = req.query.search?.trim();
    const sortBy = req.query.sortBy || 'createdAt';
    const sortOrder = req.query.sortOrder === 'asc' ? 'ASC' : 'DESC';

    const where = {};
    if (status && ['active', 'suspended', 'banned'].includes(status)) {
      where.status = status;
    }
    if (search) {
      where[Op.or] = [
        { name: { [Op.like]: `%${search}%` } },
        { email: { [Op.like]: `%${search}%` } },
      ];
    }

    const [totalUsers, activeCount, suspendedCount, bannedCount] = await Promise.all([
      User.count({ where }),
      User.count({ where: { status: 'active' } }),
      User.count({ where: { status: 'suspended' } }),
      User.count({ where: { status: 'banned' } }),
    ]);

    const totalPages = Math.ceil(totalUsers / limit);

    const users = await User.findAll({
      where,
      attributes: { exclude: ['password', 'resetToken', 'resetTokenExpire'] },
      order: [[sortBy, sortOrder]],
      limit,
      offset,
    });

    const usersWithCounts = await Promise.all(
      users.map(async (user) => {
        const propertyCount = await Property.count({ where: { postedById: user.id } });
        return {
          ...user.toJSON(),
          propertyCount,
        };
      })
    );

    res.json({
      success: true,
      users: usersWithCounts,
      pagination: {
        currentPage: page,
        totalPages,
        totalUsers,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
        limit,
      },
      statusCounts: {
        active: activeCount,
        suspended: suspendedCount,
        banned: bannedCount,
        total: activeCount + suspendedCount + bannedCount,
      },
    });
  } catch (error) {
    console.error("Error fetching users:", error);
    res.status(500).json({ success: false, message: "Error fetching users" });
  }
};

export const getUserDetails = async (req, res) => {
  try {
    const userId = req.params.id;

    const user = await User.findByPk(userId, {
      attributes: { exclude: ['password', 'resetToken', 'resetTokenExpire'] },
    });

    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const [properties, appointments] = await Promise.all([
      Property.findAll({ where: { postedById: userId }, order: [["createdAt", "DESC"]] }),
      Appointment.findAll({
        where: { userId },
        include: [{ model: Property, as: "property", attributes: ["title", "location"] }],
        order: [["createdAt", "DESC"]],
        limit: 20,
      }),
    ]);

    res.json({
      success: true,
      user: {
        ...user.toJSON(),
        propertyCount: properties.length,
        appointmentCount: appointments.length,
      },
      properties,
      appointments,
    });
  } catch (error) {
    console.error("Error fetching user details:", error);
    res.status(500).json({ success: false, message: "Error fetching user details" });
  }
};

export const suspendUser = async (req, res) => {
  try {
    const userId = req.params.id;
    const { days, reason } = req.body;

    if (!days || days < 1 || days > 365) {
      return res.status(400).json({
        success: false,
        message: "Days must be between 1 and 365",
      });
    }
    if (!reason || !reason.trim()) {
      return res.status(400).json({
        success: false,
        message: "Suspension reason is required",
      });
    }

    const user = await User.findByPk(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const suspendedUntil = new Date();
    suspendedUntil.setDate(suspendedUntil.getDate() + parseInt(days));

    user.status = 'suspended';
    user.suspendedUntil = suspendedUntil;
    user.suspendReason = reason.trim();
    user.suspendedAt = new Date();
    user.suspendedBy = req.admin.email;
    await user.save();

    await Property.update(
      { status: 'expired' },
      { where: { postedById: userId, status: 'active' } }
    );

    await logAdminActivity(
      req.admin.email,
      'suspend_user',
      'user',
      userId,
      user.name,
      { reason: reason.trim(), days: parseInt(days), suspendedUntil },
      req
    );

    try {
      await emailService.sendUserSuspended(user.email, user.name, days, reason.trim(), suspendedUntil);
    } catch (mailErr) {
      console.error("Suspension email failed (non-fatal):", mailErr.message);
    }

    res.json({
      success: true,
      message: `User suspended for ${days} days`,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        status: user.status,
        suspendedUntil,
      },
    });
  } catch (error) {
    console.error("Error suspending user:", error);
    res.status(500).json({ success: false, message: "Error suspending user" });
  }
};

export const banUser = async (req, res) => {
  try {
    const userId = req.params.id;
    const { reason } = req.body;

    if (!reason || !reason.trim()) {
      return res.status(400).json({
        success: false,
        message: "Ban reason is required",
      });
    }

    const user = await User.findByPk(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    user.status = 'banned';
    user.banReason = reason.trim();
    user.bannedAt = new Date();
    user.bannedBy = req.admin.email;
    await user.save();

    await Property.update(
      { status: 'expired' },
      { where: { postedById: userId, status: 'active' } }
    );

    await logAdminActivity(
      req.admin.email,
      'ban_user',
      'user',
      userId,
      user.name,
      { reason: reason.trim() },
      req
    );

    try {
      await emailService.sendUserBanned(user.email, user.name, reason.trim());
    } catch (mailErr) {
      console.error("Ban email failed (non-fatal):", mailErr.message);
    }

    res.json({
      success: true,
      message: "User banned successfully",
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        status: user.status,
        bannedAt: user.bannedAt,
      },
    });
  } catch (error) {
    console.error("Error banning user:", error);
    res.status(500).json({ success: false, message: "Error banning user" });
  }
};

export const unbanUser = async (req, res) => {
  try {
    const userId = req.params.id;

    const user = await User.findByPk(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    if (user.status !== 'banned' && user.status !== 'suspended') {
      return res.status(400).json({
        success: false,
        message: "User is not banned or suspended",
      });
    }

    user.status = 'active';
    user.banReason = null;
    user.suspendReason = null;
    user.bannedAt = null;
    user.suspendedAt = null;
    user.suspendedUntil = null;
    user.bannedBy = null;
    user.suspendedBy = null;
    await user.save();

    await logAdminActivity(
      req.admin.email,
      'unban_user',
      'user',
      userId,
      user.name,
      {},
      req
    );

    try {
      await emailService.sendUserReactivated(user.email, user.name);
    } catch (mailErr) {
      console.error("Reactivation email failed (non-fatal):", mailErr.message);
    }

    res.json({
      success: true,
      message: "User account reactivated",
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        status: user.status,
      },
    });
  } catch (error) {
    console.error("Error unbanning user:", error);
    res.status(500).json({ success: false, message: "Error unbanning user" });
  }
};

export const deleteUser = async (req, res) => {
  try {
    const userId = req.params.id;

    const user = await User.findByPk(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    await Property.destroy({ where: { postedById: userId } });
    await Appointment.destroy({ where: { userId } });
    await User.destroy({ where: { id: userId } });

    await logAdminActivity(
      req.admin.email,
      'delete_user',
      'user',
      userId,
      user.name,
      { email: user.email },
      req
    );

    res.json({
      success: true,
      message: "User and all associated data deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting user:", error);
    res.status(500).json({ success: false, message: "Error deleting user" });
  }
};

export const bulkSuspendUsers = async (req, res) => {
  try {
    const { userIds, days, reason } = req.body;

    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "userIds array is required and cannot be empty",
      });
    }
    if (!days || days < 1 || days > 365) {
      return res.status(400).json({
        success: false,
        message: "Days must be between 1 and 365",
      });
    }
    if (!reason || !reason.trim()) {
      return res.status(400).json({
        success: false,
        message: "Suspension reason is required",
      });
    }

    if (userIds.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Cannot suspend more than 100 users at once",
      });
    }

    const suspendedUntil = new Date();
    suspendedUntil.setDate(suspendedUntil.getDate() + parseInt(days));

    const [affectedRows] = await User.update(
      {
        status: 'suspended',
        suspendedUntil,
        suspendReason: reason.trim(),
        suspendedAt: new Date(),
        suspendedBy: req.admin.email,
      },
      { where: { id: { [Op.in]: userIds } } }
    );

    await Property.update(
      { status: 'expired' },
      { where: { postedById: { [Op.in]: userIds }, status: 'active' } }
    );

    const users = await User.findAll({
      where: { id: { [Op.in]: userIds } },
      attributes: ['name', 'email'],
    });

    await logAdminActivity(
      req.admin.email,
      'bulk_suspend_users',
      'user',
      null,
      `${affectedRows} users`,
      {
        reason: reason.trim(),
        days: parseInt(days),
        count: affectedRows,
        affectedIds: userIds,
      },
      req
    );

    try {
      await Promise.allSettled(
        users.map((user) =>
          emailService.sendUserSuspended(user.email, user.name, days, reason.trim(), suspendedUntil)
        )
      );
    } catch (mailErr) {
      console.error("Bulk suspension emails failed (non-fatal):", mailErr.message);
    }

    res.json({
      success: true,
      message: `${affectedRows} user(s) suspended successfully`,
      count: affectedRows,
    });
  } catch (error) {
    console.error("Error bulk suspending users:", error);
    res.status(500).json({ success: false, message: "Error suspending users" });
  }
};

export const bulkBanUsers = async (req, res) => {
  try {
    const { userIds, reason } = req.body;

    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "userIds array is required and cannot be empty",
      });
    }
    if (!reason || !reason.trim()) {
      return res.status(400).json({
        success: false,
        message: "Ban reason is required",
      });
    }

    if (userIds.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Cannot ban more than 100 users at once",
      });
    }

    const [affectedRows] = await User.update(
      {
        status: 'banned',
        banReason: reason.trim(),
        bannedAt: new Date(),
        bannedBy: req.admin.email,
      },
      { where: { id: { [Op.in]: userIds } } }
    );

    await Property.update(
      { status: 'expired' },
      { where: { postedById: { [Op.in]: userIds }, status: 'active' } }
    );

    const users = await User.findAll({
      where: { id: { [Op.in]: userIds } },
      attributes: ['name', 'email'],
    });

    await logAdminActivity(
      req.admin.email,
      'bulk_ban_users',
      'user',
      null,
      `${affectedRows} users`,
      {
        reason: reason.trim(),
        count: affectedRows,
        affectedIds: userIds,
      },
      req
    );

    try {
      await Promise.allSettled(
        users.map((user) =>
          emailService.sendUserBanned(user.email, user.name, reason.trim())
        )
      );
    } catch (mailErr) {
      console.error("Bulk ban emails failed (non-fatal):", mailErr.message);
    }

    res.json({
      success: true,
      message: `${affectedRows} user(s) banned successfully`,
      count: affectedRows,
    });
  } catch (error) {
    console.error("Error bulk banning users:", error);
    res.status(500).json({ success: false, message: "Error banning users" });
  }
};

export const bulkApproveProperties = async (req, res) => {
  try {
    const { propertyIds } = req.body;

    if (!Array.isArray(propertyIds) || propertyIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "propertyIds array is required and cannot be empty",
      });
    }

    if (propertyIds.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Cannot approve more than 100 properties at once",
      });
    }

    const [affectedRows] = await Property.update(
      { status: 'active', rejectionReason: '' },
      { where: { id: { [Op.in]: propertyIds } } }
    );

    const properties = await Property.findAll({
      where: { id: { [Op.in]: propertyIds } },
      include: [{ model: User, as: "postedBy", attributes: ["name", "email"] }],
      attributes: ["title", "id"],
    });

    await logAdminActivity(
      req.admin.email,
      'bulk_approve_properties',
      'property',
      null,
      `${affectedRows} properties`,
      {
        count: affectedRows,
        affectedIds: propertyIds,
      },
      req
    );

    try {
      await Promise.allSettled(
        properties.map((property) => {
          if (property.postedBy?.email) {
            return emailService.sendListingApproved(
              property.postedBy.email,
              property.title,
              property._id.toString()
            );
          }
          return Promise.resolve();
        })
      );
    } catch (mailErr) {
      console.error("Bulk approval emails failed (non-fatal):", mailErr.message);
    }

    res.json({
      success: true,
      message: `${affectedRows} property(ies) approved successfully`,
      count: affectedRows,
    });
  } catch (error) {
    console.error("Error bulk approving properties:", error);
    res.status(500).json({ success: false, message: "Error approving properties" });
  }
};

export const bulkRejectProperties = async (req, res) => {
  try {
    const { propertyIds, reason } = req.body;

    if (!Array.isArray(propertyIds) || propertyIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "propertyIds array is required and cannot be empty",
      });
    }
    if (!reason || !reason.trim()) {
      return res.status(400).json({
        success: false,
        message: "Rejection reason is required",
      });
    }

    if (propertyIds.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Cannot reject more than 100 properties at once",
      });
    }

    const [affectedRows] = await Property.update(
      { status: 'rejected', rejectionReason: reason.trim() },
      { where: { id: { [Op.in]: propertyIds } } }
    );

    const properties = await Property.findAll({
      where: { id: { [Op.in]: propertyIds } },
      include: [{ model: User, as: "postedBy", attributes: ["name", "email"] }],
      attributes: ["title", "id"],
    });

    await logAdminActivity(
      req.admin.email,
      'bulk_reject_properties',
      'property',
      null,
      `${affectedRows} properties`,
      {
        reason: reason.trim(),
        count: affectedRows,
        affectedIds: propertyIds,
      },
      req
    );

    try {
      await Promise.allSettled(
        properties.map((property) => {
          if (property.postedBy?.email) {
            return emailService.sendListingRejected(
              property.postedBy.email,
              property.title,
              reason.trim()
            );
          }
          return Promise.resolve();
        })
      );
    } catch (mailErr) {
      console.error("Bulk rejection emails failed (non-fatal):", mailErr.message);
    }

    res.json({
      success: true,
      message: `${affectedRows} property(ies) rejected successfully`,
      count: affectedRows,
    });
  } catch (error) {
    console.error("Error bulk rejecting properties:", error);
    res.status(500).json({ success: false, message: "Error rejecting properties" });
  }
};

export const bulkDeleteProperties = async (req, res) => {
  try {
    const { propertyIds } = req.body;

    if (!Array.isArray(propertyIds) || propertyIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "propertyIds array is required and cannot be empty",
      });
    }

    if (propertyIds.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete more than 100 properties at once",
      });
    }

    const affectedRows = await Property.destroy({
      where: { id: { [Op.in]: propertyIds } },
    });

    await logAdminActivity(
      req.admin.email,
      'bulk_delete_properties',
      'property',
      null,
      `${affectedRows} properties`,
      {
        count: affectedRows,
        affectedIds: propertyIds,
      },
      req
    );

    res.json({
      success: true,
      message: `${affectedRows} property(ies) deleted successfully`,
      count: affectedRows,
    });
  } catch (error) {
    console.error("Error bulk deleting properties:", error);
    res.status(500).json({ success: false, message: "Error deleting properties" });
  }
};

export const getActivityLogs = async (req, res) => {
  try {
    try {
      await sequelize.authenticate();
    } catch {
      console.warn('Database not connected for getActivityLogs');
      return res.status(503).json({
        success: false,
        message: 'Database connection unavailable',
        code: 'DB_NOT_CONNECTED',
      });
    }

    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const offset = (page - 1) * limit;

    const where = {};

    if (req.query.action) {
      where.action = req.query.action;
    }
    if (req.query.targetType) {
      where.targetType = req.query.targetType;
    }
    if (req.query.adminEmail) {
      where.adminEmail = req.query.adminEmail;
    }

    if (req.query.startDate || req.query.endDate) {
      where.createdAt = {};
      if (req.query.startDate) {
        where.createdAt[Op.gte] = new Date(req.query.startDate);
      }
      if (req.query.endDate) {
        where.createdAt[Op.lte] = new Date(req.query.endDate);
      }
    }

    const totalLogs = await AdminActivityLog.count({ where });
    const totalPages = Math.ceil(totalLogs / limit);

    const logs = await AdminActivityLog.findAll({
      where,
      order: [["createdAt", "DESC"]],
      limit,
      offset,
    });

    res.json({
      success: true,
      logs,
      pagination: {
        currentPage: page,
        totalPages,
        totalLogs,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
        limit,
      },
    });
  } catch (error) {
    console.error("Error fetching activity logs:", error);
    res.status(500).json({ success: false, message: "Error fetching activity logs" });
  }
};

export const exportActivityLogs = async (req, res) => {
  try {
    const where = {};

    if (req.query.action) where.action = req.query.action;
    if (req.query.targetType) where.targetType = req.query.targetType;
    if (req.query.adminEmail) where.adminEmail = req.query.adminEmail;

    if (req.query.startDate || req.query.endDate) {
      where.createdAt = {};
      if (req.query.startDate) where.createdAt[Op.gte] = new Date(req.query.startDate);
      if (req.query.endDate) where.createdAt[Op.lte] = new Date(req.query.endDate);
    }

    const logs = await AdminActivityLog.findAll({
      where,
      order: [["createdAt", "DESC"]],
      limit: 10000,
    });

    const csvWriter = createCsvWriter.createObjectCsvWriter({
      path: '/tmp/activity-logs.csv',
      header: [
        { id: 'createdAt', title: 'Timestamp' },
        { id: 'adminEmail', title: 'Admin' },
        { id: 'action', title: 'Action' },
        { id: 'targetType', title: 'Target Type' },
        { id: 'targetName', title: 'Target' },
        { id: 'reason', title: 'Reason' },
        { id: 'count', title: 'Count' },
        { id: 'ipAddress', title: 'IP Address' },
      ],
    });

    const records = logs.map((log) => ({
      createdAt: log.createdAt.toISOString(),
      adminEmail: log.adminEmail,
      action: log.action,
      targetType: log.targetType,
      targetName: log.targetName || '',
      reason: log.metadata?.reason || '',
      count: log.metadata?.count || '',
      ipAddress: log.ipAddress,
    }));

    await csvWriter.writeRecords(records);

    res.download('/tmp/activity-logs.csv', 'activity-logs.csv', (err) => {
      if (err) {
        console.error('CSV download error:', err);
      }
      try {
        fs.unlinkSync('/tmp/activity-logs.csv');
      } catch (unlinkErr) {
        console.error('Failed to delete temp file:', unlinkErr);
      }
    });
  } catch (error) {
    console.error("Error exporting activity logs:", error);
    res.status(500).json({ success: false, message: "Error exporting activity logs" });
  }
};

export const getUserStats = async (req, res) => {
  try {
    try {
      await sequelize.authenticate();
    } catch {
      console.warn('Database not connected for getUserStats');
      return res.status(503).json({
        success: false,
        message: 'Database connection unavailable',
        code: 'DB_NOT_CONNECTED',
      });
    }

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const [
      totalUsers,
      activeUsers,
      suspendedUsers,
      bannedUsers,
      newUsersLast30Days,
      topUsers,
    ] = await Promise.all([
      User.count().catch(() => 0),
      User.count({ where: { status: 'active' } }).catch(() => 0),
      User.count({ where: { status: 'suspended' } }).catch(() => 0),
      User.count({ where: { status: 'banned' } }).catch(() => 0),
      sequelize.query(
        `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS _id, COUNT(*) AS count
         FROM users
         WHERE created_at >= ?
         GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
         ORDER BY _id ASC`,
        { type: sequelize.QueryTypes.SELECT, replacements: [thirtyDaysAgo] }
      ).catch(() => []),
      sequelize.query(
        `SELECT u.name, u.email, COUNT(p.id) AS propertyCount
         FROM properties p
         JOIN users u ON p.posted_by = u.id
         WHERE p.posted_by IS NOT NULL
         GROUP BY u.id, u.name, u.email
         ORDER BY propertyCount DESC
         LIMIT 10`,
        { type: sequelize.QueryTypes.SELECT }
      ).catch(() => []),
    ]);

    const labels = [];
    const data = [];
    for (let i = 30; i >= 0; i--) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      const dateString = date.toISOString().split('T')[0];
      labels.push(dateString);

      const stat = newUsersLast30Days.find((s) => s._id === dateString);
      data.push(stat ? stat.count : 0);
    }

    res.json({
      success: true,
      data: {
        Total: totalUsers,
        Active: activeUsers,
        Suspended: suspendedUsers,
        Banned: bannedUsers,
        newUsersByDay: newUsersLast30Days,
        newUsersChart: {
          labels,
          datasets: [{
            label: 'New Users',
            data,
            borderColor: '#3B82F6',
            backgroundColor: 'rgba(59, 130, 246, 0.1)',
            tension: 0.4,
            fill: true,
          }],
        },
        topUsers,
      },
    });
  } catch (error) {
    console.error("Error fetching user stats:", error);
    res.status(500).json({ success: false, message: "Error fetching user stats" });
  }
};

export const getPropertyStats = async (req, res) => {
  try {
    try {
      await sequelize.authenticate();
    } catch {
      console.warn('Database not connected for getPropertyStats');
      return res.status(503).json({
        success: false,
        message: 'Database connection unavailable',
        code: 'DB_NOT_CONNECTED',
      });
    }

    const [
      totalProperties,
      activeProperties,
      pendingProperties,
      rejectedProperties,
      expiredProperties,
      propertiesByType,
      topLocations,
      approvalRate,
    ] = await Promise.all([
      Property.count().catch(() => 0),
      Property.count({ where: { status: 'active' } }).catch(() => 0),
      Property.count({ where: { status: 'pending' } }).catch(() => 0),
      Property.count({ where: { status: 'rejected' } }).catch(() => 0),
      Property.count({ where: { status: 'expired' } }).catch(() => 0),
      sequelize.query(
        `SELECT type AS _id, COUNT(*) AS count
         FROM properties
         GROUP BY type
         ORDER BY count DESC`,
        { type: sequelize.QueryTypes.SELECT }
      ).catch(() => []),
      sequelize.query(
        `SELECT location AS _id, COUNT(*) AS count
         FROM properties
         GROUP BY location
         ORDER BY count DESC
         LIMIT 10`,
        { type: sequelize.QueryTypes.SELECT }
      ).catch(() => []),
      (async () => {
        const approved = await Property.count({
          where: { status: 'active', postedById: { [Op.ne]: null } },
        }).catch(() => 0);
        const rejected = await Property.count({ where: { status: 'rejected' } }).catch(() => 0);
        const total = approved + rejected;
        return total > 0 ? ((approved / total) * 100).toFixed(1) : 0;
      })(),
    ]);

    const [priceAgg] = await sequelize.query(
      `SELECT AVG(price) AS avgPrice FROM properties`,
      { type: sequelize.QueryTypes.SELECT }
    );
    const avgPrice = parseFloat(priceAgg?.avgPrice || 0);

    res.json({
      success: true,
      data: {
        totalProperties,
        activeProperties,
        pendingCount: pendingProperties,
        rejectedCount: rejectedProperties,
        approvedCount: activeProperties,
        expiredProperties,
        avgPrice: Math.round(avgPrice),
        approvalRate: parseFloat(approvalRate),
        propertiesByType,
        topLocations,
      },
    });
  } catch (error) {
    console.error("Error fetching property stats:", error);
    res.status(500).json({ success: false, message: "Error fetching property stats" });
  }
};

export const getEnhancedOverview = async (req, res) => {
  try {
    try {
      await sequelize.authenticate();
    } catch {
      console.warn('Database not connected for getEnhancedOverview');
      return res.status(503).json({
        success: false,
        message: 'Database connection unavailable',
        code: 'DB_NOT_CONNECTED',
      });
    }

    const [
      totalProperties,
      activeListings,
      pendingListings,
      totalUsers,
      pendingAppointments,
      totalRevenue,
      avgPropertyPrice,
      appointmentCompletionRate,
      viewsData,
    ] = await Promise.all([
      Property.count().catch(() => 0),
      Property.count({ where: { status: 'active' } }).catch(() => 0),
      Property.count({ where: { status: 'pending' } }).catch(() => 0),
      User.count().catch(() => 0),
      Appointment.count({ where: { status: 'pending' } }).catch(() => 0),
      sequelize.query(
        `SELECT SUM(price) AS total FROM properties WHERE status = 'active'`,
        { type: sequelize.QueryTypes.SELECT }
      ).then((result) => parseFloat(result[0]?.total || 0)).catch(() => 0),
      sequelize.query(
        `SELECT AVG(price) AS avg FROM properties WHERE status = 'active'`,
        { type: sequelize.QueryTypes.SELECT }
      ).then((result) => parseFloat(result[0]?.avg || 0)).catch(() => 0),
      (async () => {
        try {
          const total = await Appointment.count().catch(() => 0);
          const completed = await Appointment.count({ where: { status: 'completed' } }).catch(() => 0);
          return total > 0 ? ((completed / total) * 100).toFixed(1) : 0;
        } catch (error) {
          return 0;
        }
      })(),
      getViewsData().catch(() => ({ labels: [], datasets: [] })),
    ]);

    res.json({
      success: true,
      data: {
        totalProperties,
        activeListings,
        pendingListings,
        totalUsers,
        pendingAppointments,
        totalPlatformValue: totalRevenue,
        avgPropertyPrice,
        appointmentCompletionRate: parseFloat(appointmentCompletionRate),
        viewsData,
      },
    });
  } catch (error) {
    console.error("Error fetching enhanced overview:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: "Error fetching enhanced overview" });
    }
  }
};
