import { Op } from 'sequelize';
import sequelize from '../config/sequelize.js';
import db from '../models/index.js';
import emailService from '../services/emailService.js';
import { getMeetingLinkTemplate } from '../email.js';

const { Stat: Stats, Property, Appointment, AppointmentGuest, AppointmentFeedback, User } = db;

const formatRecentProperties = (properties) => {
  return properties.map(property => ({
    type: 'property',
    description: `New property listed: ${property.title}`,
    timestamp: property.created_at
  }));
};

const formatRecentAppointments = (appointments) => {
  return appointments.map(appointment => ({
    type: 'appointment',
    description: `${appointment.user ? appointment.user.name : 'Guest'} scheduled viewing for ${appointment.property ? appointment.property.title : 'Unknown'}`,
    timestamp: appointment.created_at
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
      revenue
    ] = await Promise.all([
      Property.count(),
      Property.count({ where: { status: 'active' } }),
      User.count(),
      Appointment.count({ where: { status: 'pending' } }),
      getRecentActivity(),
      getViewsData(),
      calculateRevenue()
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
        revenue
      }
    });
  } catch (error) {
    console.error('Admin stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching admin statistics'
    });
  }
};

const getRecentActivity = async () => {
  try {
    const [recentProperties, recentAppointments] = await Promise.all([
      Property.findAll({
        attributes: ['title', 'created_at'],
        order: [['created_at', 'DESC']],
        limit: 5,
      }),
      Appointment.findAll({
        order: [['created_at', 'DESC']],
        limit: 5,
        include: [
          { model: Property, as: 'property', attributes: ['title'] },
          { model: User, as: 'user', attributes: ['name'] },
        ],
      }),
    ]);

    return [
      ...formatRecentProperties(recentProperties),
      ...formatRecentAppointments(recentAppointments)
    ].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  } catch (error) {
    console.error('Error getting recent activity:', error);
    return [];
  }
};

const getViewsData = async () => {
  try {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const [stats] = await sequelize.query(
      `SELECT DATE_FORMAT(timestamp, '%Y-%m-%d') as date, COUNT(*) as count
       FROM stats
       WHERE endpoint LIKE '/api/products/single/%'
         AND method = 'GET'
         AND timestamp >= :thirtyDaysAgo
       GROUP BY DATE_FORMAT(timestamp, '%Y-%m-%d')
       ORDER BY date ASC`,
      {
        replacements: { thirtyDaysAgo },
        type: sequelize.QueryTypes.SELECT,
      }
    );

    const rows = Array.isArray(stats) ? stats : [];

    const labels = [];
    const data = [];
    for (let i = 30; i >= 0; i--) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      const dateString = date.toISOString().split('T')[0];
      labels.push(dateString);

      const stat = rows.find(s => s.date === dateString);
      data.push(stat ? parseInt(stat.count, 10) : 0);
    }

    return {
      labels,
      datasets: [{
        label: 'Property Views',
        data,
        borderColor: 'rgb(75, 192, 192)',
        backgroundColor: 'rgba(75, 192, 192, 0.2)',
        tension: 0.4,
        fill: true
      }]
    };
  } catch (error) {
    console.error('Error generating chart data:', error);
    return {
      labels: [],
      datasets: [{
        label: 'Property Views',
        data: [],
        borderColor: 'rgb(75, 192, 192)',
        backgroundColor: 'rgba(75, 192, 192, 0.2)',
        tension: 0.4,
        fill: true
      }]
    };
  }
};

const calculateRevenue = async () => {
  try {
    const result = await Property.sum('price');
    return result || 0;
  } catch (error) {
    console.error('Error calculating revenue:', error);
    return 0;
  }
};

export const getAllAppointments = async (req, res) => {
  try {
    const appointments = await Appointment.findAll({
      order: [['created_at', 'DESC']],
      include: [
        { model: Property, as: 'property', attributes: ['title', 'location'] },
        { model: User, as: 'user', attributes: ['name', 'email'] },
        { model: AppointmentGuest, as: 'guestInfo' },
      ],
    });

    res.json({
      success: true,
      appointments: appointments.map(a => a.toJSON())
    });
  } catch (error) {
    console.error('Error fetching appointments:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching appointments'
    });
  }
};

export const scheduleViewing = async (req, res) => {
  try {
    const { propertyId, date, time, notes, name, email, phone, message } = req.body;

    const userId = req.user?.id;
    const guestEmail = email;
    const guestName = name;

    const property = await Property.findByPk(propertyId);
    if (!property) {
      return res.status(404).json({
        success: false,
        message: 'Property not found'
      });
    }

    const existingAppointment = await Appointment.findOne({
      where: {
        propertyId,
        date,
        time,
        status: { [Op.ne]: 'cancelled' }
      }
    });

    if (existingAppointment) {
      return res.status(400).json({
        success: false,
        message: 'This time slot is already booked'
      });
    }

    const appointment = await Appointment.create({
      propertyId,
      date,
      time,
      notes: notes || message || '',
      status: 'pending',
      userId: userId || null,
    });

    if (!userId && guestName && guestEmail) {
      await AppointmentGuest.create({
        appointmentId: appointment.id,
        name: guestName,
        email: guestEmail,
        phone: phone || null,
      });
    }

    const populated = await Appointment.findByPk(appointment.id, {
      include: [
        { model: Property, as: 'property' },
        { model: User, as: 'user' },
        { model: AppointmentGuest, as: 'guestInfo' },
      ],
    });

    const recipientEmail = userId ? req.user.email : guestEmail;
    if (recipientEmail) {
      emailService.sendAppointmentScheduled(recipientEmail, populated, date, time, notes || message || '').catch(emailErr => {
        console.error('Confirmation email failed:', emailErr.message);
      });
    }

    const userDetails = {
      name: userId ? req.user.name : (guestName || 'Guest'),
      email: userId ? req.user.email : guestEmail,
      phone: phone || '',
    };
    emailService.sendAppointmentNotificationToAdmin(populated, userDetails).catch(err => {
      console.error('Admin appointment notification failed:', err.message);
    });

    res.status(201).json({
      success: true,
      message: 'Viewing scheduled successfully',
      appointment: populated.toJSON()
    });
  } catch (error) {
    console.error('Error scheduling viewing:', error);
    res.status(500).json({
      success: false,
      message: 'Error scheduling viewing'
    });
  }
};

export const cancelAppointment = async (req, res) => {
  try {
    const appointmentId = req.params.id;
    const appointment = await Appointment.findByPk(appointmentId, {
      include: [
        { model: Property, as: 'property', attributes: ['title'] },
        { model: User, as: 'user', attributes: ['email'] },
        { model: AppointmentGuest, as: 'guestInfo' },
      ],
    });

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message: 'Appointment not found'
      });
    }

    if (appointment.userId && req.user && appointment.userId !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to cancel this appointment'
      });
    }

    appointment.status = 'cancelled';
    appointment.cancelReason = req.body.reason || 'Cancelled by user';
    await appointment.save();

    const recipientEmail = appointment.user?.email || appointment.guestInfo?.email;
    if (recipientEmail) {
      emailService.sendAppointmentStatusUpdate(recipientEmail, appointment, 'cancelled').catch(emailErr => {
        console.error('Cancellation email failed:', emailErr.message);
      });
    }

    res.json({
      success: true,
      message: 'Appointment cancelled successfully'
    });
  } catch (error) {
    console.error('Error cancelling appointment:', error);
    res.status(500).json({
      success: false,
      message: 'Error cancelling appointment'
    });
  }
};

export const getAppointmentsByUser = async (req, res) => {
  try {
    const appointments = await Appointment.findAll({
      where: { userId: req.user.id },
      order: [['date', 'ASC']],
      include: [
        {
          model: Property,
          as: 'property',
          include: [
            { model: db.PropertyImage, as: 'images', separate: true, order: [['order', 'ASC']] },
          ],
        },
      ],
    });

    res.json({
      success: true,
      appointments: appointments.map(a => a.toJSON())
    });
  } catch (error) {
    console.error('Error fetching user appointments:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching appointments'
    });
  }
};

export const updateAppointmentMeetingLink = async (req, res) => {
  try {
    const { appointmentId, meetingLink } = req.body;

    await Appointment.update(
      { meetingLink },
      { where: { id: appointmentId } }
    );

    const appointment = await Appointment.findByPk(appointmentId, {
      include: [
        { model: Property, as: 'property' },
        { model: User, as: 'user' },
        { model: AppointmentGuest, as: 'guestInfo' },
      ],
    });

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message: 'Appointment not found'
      });
    }

    const recipientEmail = appointment.user?.email || appointment.guestInfo?.email;
    if (recipientEmail) {
      emailService.sendEmailSafely(
        recipientEmail,
        'Your Virtual Meeting Link - BuildEstate',
        getMeetingLinkTemplate(appointment, meetingLink)
      );
    }

    res.json({
      success: true,
      message: 'Meeting link updated successfully',
      appointment: appointment.toJSON()
    });
  } catch (error) {
    console.error('Error updating meeting link:', error);
    res.status(500).json({
      success: false,
      message: 'Error updating meeting link'
    });
  }
};

export const getAppointmentStats = async (req, res) => {
  try {
    const [pending, confirmed, cancelled, completed] = await Promise.all([
      Appointment.count({ where: { status: 'pending' } }),
      Appointment.count({ where: { status: 'confirmed' } }),
      Appointment.count({ where: { status: 'cancelled' } }),
      Appointment.count({ where: { status: 'completed' } })
    ]);

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const [dailyStats] = await sequelize.query(
      `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') as date, COUNT(*) as count
       FROM appointments
       WHERE created_at >= :thirtyDaysAgo
       GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
       ORDER BY date ASC`,
      {
        replacements: { thirtyDaysAgo },
        type: sequelize.QueryTypes.SELECT,
      }
    );

    res.json({
      success: true,
      stats: {
        total: pending + confirmed + cancelled + completed,
        pending,
        confirmed,
        cancelled,
        completed,
        dailyStats: Array.isArray(dailyStats) ? dailyStats : []
      }
    });
  } catch (error) {
    console.error('Error fetching appointment stats:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching appointment statistics'
    });
  }
};

export const submitAppointmentFeedback = async (req, res) => {
  try {
    const { id } = req.params;
    const { rating, comment } = req.body;

    const appointment = await Appointment.findByPk(id);

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message: 'Appointment not found'
      });
    }

    if (appointment.userId !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to submit feedback for this appointment'
      });
    }

    await AppointmentFeedback.create({
      appointmentId: appointment.id,
      rating,
      comment,
    });

    appointment.status = 'completed';
    await appointment.save();

    res.json({
      success: true,
      message: 'Feedback submitted successfully'
    });
  } catch (error) {
    console.error('Error submitting feedback:', error);
    res.status(500).json({
      success: false,
      message: 'Error submitting feedback'
    });
  }
};

export const getUpcomingAppointments = async (req, res) => {
  try {
    const now = new Date();
    const appointments = await Appointment.findAll({
      where: {
        userId: req.user.id,
        date: { [Op.gte]: now },
        status: { [Op.in]: ['pending', 'confirmed'] }
      },
      order: [['date', 'ASC'], ['time', 'ASC']],
      limit: 5,
      include: [
        {
          model: Property,
          as: 'property',
          include: [
            { model: db.PropertyImage, as: 'images', separate: true, order: [['order', 'ASC']] },
          ],
        },
      ],
    });

    res.json({
      success: true,
      appointments: appointments.map(a => a.toJSON())
    });
  } catch (error) {
    console.error('Error fetching upcoming appointments:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching upcoming appointments'
    });
  }
};
