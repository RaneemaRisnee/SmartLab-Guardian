const mongoose = require('mongoose');
const { lowerEnum, normalizeDeviceType, compactRegNo } = require('../utils/normalize');

const examSessionSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: [true, 'Exam name is required'], trim: true },
    lab: { type: mongoose.Schema.Types.ObjectId, ref: 'Lab', required: true, index: true },
    examDate: { type: Date, required: true, index: true },
    startTime: { type: String, required: true, trim: true }, // "09:00"
    endTime: { type: String, required: true, trim: true }, // "11:00"
    status: {
      type: String,
      set: lowerEnum,
      enum: ['draft', 'scheduled', 'active', 'completed', 'cancelled'],
      default: 'draft',
      index: true
    },

    examType: {
      type: String,
      set: (value) => {
        const key = lowerEnum(value);
        return { endsemester: 'end-semester', 'end-semester-exam': 'end-semester', ica: 'ica', 'ica-exam': 'ica', lms: 'lms-quiz', quiz: 'lms-quiz', 'lms-quiz': 'lms-quiz', 'lmsquiz': 'lms-quiz' }[key] || key;
      },
      enum: ['end-semester', 'ica', 'lms-quiz'],
      default: 'end-semester',
      index: true
    },
    autoSignIn: { type: Boolean, default: true },
    autoStart: { type: Boolean, default: true },
    autoEnd: { type: Boolean, default: true },
    startedAt: { type: Date },
    endedAt: { type: Date },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    notes: { type: String, trim: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('ExamSession', examSessionSchema);
