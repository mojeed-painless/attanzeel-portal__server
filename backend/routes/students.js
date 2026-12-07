const express = require('express');
const User = require('../models/User');
const { authMiddleware, authorize } = require('../middleware/auth');

const router = express.Router();

const PROMOTION_STEPS = [
  { from: 'Play Group', to: 'Kindergarten 1' },
  { from: 'Kindergarten 1', to: 'Kindergarten 2' },
  { from: 'Kindergarten 2', to: 'Nursery 1' },
  { from: 'Nursery 1', to: 'Nursery 2' },
  { from: 'Nursery 2', to: 'Primary 1' },
  { from: 'Primary 1', to: 'Primary 2' },
  { from: 'Primary 2', to: 'Primary 3' },
  { from: 'Primary 3', to: 'Primary 4' },
  { from: 'Primary 4', to: 'Primary 5' },
  { from: 'Primary 5', to: 'JSS 1' },
  { from: 'JSS 1', to: 'JSS 2' },
  { from: 'JSS 2', to: 'JSS 3' },
  { from: 'JSS 3', to: 'SS 1', department: 'Science' },
  { from: 'SS 1', to: 'SS 2' },
  { from: 'SS 2', to: 'SS 3' },
  { from: 'SS 3', to: 'Graduated', graduated: true },
];

const DEMOTION_STEPS = [
  { from: 'Graduated', to: 'SS 3' },
  { from: 'SS 3', to: 'SS 2' },
  { from: 'SS 2', to: 'SS 1' },
  { from: 'SS 1', to: 'JSS 3', clearDepartment: true },
  { from: 'JSS 3', to: 'JSS 2' },
  { from: 'JSS 2', to: 'JSS 1' },
  { from: 'JSS 1', to: 'Primary 5' },
  { from: 'Primary 5', to: 'Primary 4' },
  { from: 'Primary 4', to: 'Primary 3' },
  { from: 'Primary 3', to: 'Primary 2' },
  { from: 'Primary 2', to: 'Primary 1' },
  { from: 'Primary 1', to: 'Nursery 2' },
  { from: 'Nursery 2', to: 'Nursery 1' },
  { from: 'Nursery 1', to: 'Kindergarten 2' },
  { from: 'Kindergarten 2', to: 'Kindergarten 1' },
  { from: 'Kindergarten 1', to: 'Play Group' },
];

/** Promote each student exactly one step based on their class at request time. */
router.post('/promote', authMiddleware, authorize('admin'), async (req, res) => {
  try {
    const sourceClasses = PROMOTION_STEPS.map(({ from }) => from);
    const students = await User.find({
      role: 'student',
      class: { $in: sourceClasses },
    }).select('_id class').lean();

    const studentsByClass = new Map(sourceClasses.map((className) => [className, []]));
    students.forEach((student) => studentsByClass.get(student.class)?.push(student._id));

    const transitionCounts = PROMOTION_STEPS.map(({ from, to, department, graduated }) => ({
      from,
      to,
      graduated: Boolean(graduated),
      count: studentsByClass.get(from).length,
    }));

    const operations = PROMOTION_STEPS.flatMap(({ from, to, department }) => {
      const studentIds = studentsByClass.get(from);
      if (!studentIds.length) return [];

      return [{
        updateMany: {
          filter: { _id: { $in: studentIds }, role: 'student', class: from },
          update: {
            $set: {
              class: to,
              ...(department ? { department } : {}),
            },
          },
        },
      }];
    });

    const writeResult = operations.length ? await User.bulkWrite(operations) : null;
    const graduatedCount = transitionCounts.find(({ graduated }) => graduated)?.count || 0;
    const eligibleCount = transitionCounts.reduce((total, transition) => total + transition.count, 0);

    return res.status(200).json({
      success: true,
      message: 'Student promotion completed',
      promotedCount: eligibleCount - graduatedCount,
      graduatedCount,
      updatedCount: writeResult?.modifiedCount || 0,
      transitions: transitionCounts,
    });
  } catch (error) {
    console.error('Promote students error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error promoting students',
    });
  }
});

/** Demote each student exactly one step based on their class at request time. */
router.post('/demote', authMiddleware, authorize('admin'), async (req, res) => {
  try {
    const sourceClasses = DEMOTION_STEPS.map(({ from }) => from);
    const students = await User.find({
      role: 'student',
      class: { $in: sourceClasses },
    }).select('_id class').lean();

    const studentsByClass = new Map(sourceClasses.map((className) => [className, []]));
    students.forEach((student) => studentsByClass.get(student.class)?.push(student._id));

    const transitionCounts = DEMOTION_STEPS.map(({ from, to }) => ({
      from,
      to,
      count: studentsByClass.get(from).length,
    }));

    const operations = DEMOTION_STEPS.flatMap(({ from, to, clearDepartment }) => {
      const studentIds = studentsByClass.get(from);
      if (!studentIds.length) return [];

      const update = { $set: { class: to } };
      if (clearDepartment) update.$unset = { department: 1 };

      return [{
        updateMany: {
          filter: { _id: { $in: studentIds }, role: 'student', class: from },
          update,
        },
      }];
    });

    const writeResult = operations.length ? await User.bulkWrite(operations) : null;
    const demotedCount = transitionCounts.reduce((total, transition) => total + transition.count, 0);

    return res.status(200).json({
      success: true,
      message: 'Student demotion completed',
      demotedCount,
      updatedCount: writeResult?.modifiedCount || 0,
      unchangedCount: await User.countDocuments({ role: 'student', class: 'Play Group' }),
      transitions: transitionCounts,
    });
  } catch (error) {
    console.error('Demote students error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error demoting students',
    });
  }
});

/**
 * Get all students
 * GET /api/students
 */
router.get('/', async (req, res) => {
  try {
    const students = await User.find({
      role: 'student'
    }).select('_id firstName lastName username class department isActive createdAt').sort('firstName');

    return res.status(200).json({
      success: true,
      students: students.map(student => ({
        id: student._id,
        firstName: student.firstName,
        lastName: student.lastName,
        username: student.username,
        class: student.class,
        department: student.department,
        isActive: student.isActive !== false,
        createdAt: student.createdAt
      })),
      count: students.length
    });
  } catch (error) {
    console.error('Get all students error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error retrieving students'
    });
  }
});

/**
 * Get students by class
 * GET /api/students/class/:className
 */
router.get('/class/:className', async (req, res) => {
  try {
    const { className } = req.params;

    const students = await User.find({
      role: 'student',
      class: className
    }).select('firstName lastName admissionNumber class department').sort('firstName');

    return res.status(200).json({
      success: true,
      students: students.map(student => ({
        id: student._id,
        name: `${student.firstName} ${student.lastName}`,
        admissionNumber: student.admissionNumber,
        class: student.class,
        department: student.department
      })),
      count: students.length
    });
  } catch (error) {
    console.error('Get students by class error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error retrieving students'
    });
  }
});

/**
 * Get students by class and department
 * GET /api/students/class/:className/department/:department
 */
router.get('/class/:className/department/:department', async (req, res) => {
  try {
    const { className, department } = req.params;

    const students = await User.find({
      role: 'student',
      class: className,
      department: department
    }).select('firstName lastName admissionNumber class department').sort('firstName');

    return res.status(200).json({
      success: true,
      students: students.map(student => ({
        id: student._id,
        name: `${student.firstName} ${student.lastName}`,
        admissionNumber: student.admissionNumber,
        class: student.class,
        department: student.department
      })),
      count: students.length
    });
  } catch (error) {
    console.error('Get students by class and department error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error retrieving students'
    });
  }
});

/**
 * Get next available student username
 * GET /api/students/next-username
 */
router.get('/next-username', async (req, res) => {
  try {
    const highestStudent = await User.find({
      role: 'student',
      username: { $regex: /^asi\d{5}$/i }
    })
      .select('username')
      .sort({ username: -1 })
      .limit(1);

    let nextUsername = 'asi00001';

    if (highestStudent.length > 0) {
      const match = highestStudent[0].username.match(/^asi(\d{5})$/i);
      if (match) {
        const highestNumber = parseInt(match[1], 10);
        const nextNumber = highestNumber + 1;
        nextUsername = `asi${String(nextNumber).padStart(5, '0')}`.toLowerCase();
      }
    }

    return res.status(200).json({
      success: true,
      nextUsername,
    });
  } catch (error) {
    console.error('Get next student username error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error retrieving next username'
    });
  }
});

/**
 * Get student by ID
 * GET /api/students/:id
 */
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const student = await User.findById(id).select('_id firstName lastName username email class department isActive createdAt');

    if (!student) {
      return res.status(404).json({
        success: false,
        message: 'Student not found'
      });
    }

    return res.status(200).json({
      success: true,
      student: {
        id: student._id,
        firstName: student.firstName,
        lastName: student.lastName,
        username: student.username,
        email: student.email,
        class: student.class,
        department: student.department,
        isActive: student.isActive !== false,
        createdAt: student.createdAt
      }
    });
  } catch (error) {
    console.error('Get student by ID error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error retrieving student'
    });
  }
});

/**
 * Update student approval status
 * PATCH /api/students/:id/approval
 */
router.patch('/:id/approval', async (req, res) => {
  try {
    const { id } = req.params;
    const { isApproved } = req.body;

    const student = await User.findByIdAndUpdate(
      id,
      { isActive: isApproved },
      { new: true }
    );

    if (!student) {
      return res.status(404).json({
        success: false,
        message: 'Student not found'
      });
    }

    return res.status(200).json({
      success: true,
      message: isApproved ? 'Student activated' : 'Student deactivated',
      student: {
        id: student._id,
        firstName: student.firstName,
        lastName: student.lastName,
        isActive: student.isActive
      }
    });
  } catch (error) {
    console.error('Update student approval error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error updating student approval'
    });
  }
});

/**
 * Delete a student
 * DELETE /api/students/:id
 */
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const student = await User.findByIdAndDelete(id);

    if (!student) {
      return res.status(404).json({
        success: false,
        message: 'Student not found'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Student deleted successfully'
    });
  } catch (error) {
    console.error('Delete student error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error deleting student'
    });
  }
});

module.exports = router;