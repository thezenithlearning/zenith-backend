import mongoose, { Schema } from 'mongoose';
import { publishSchemaFields } from '../../utils/publishing.js';

const schema = new Schema({
  title: { type: String, required: true, maxlength: 200 },
  slug: { type: String, required: true, unique: true },
  description: { type: String, required: true, maxlength: 5000 },
  category: { type: Schema.Types.ObjectId, ref: 'CourseCategory', required: true },
  videoUrl: { type: String, required: true },
  posterUrl: { type: String, required: true },
  durationSeconds: { type: Number, required: true, min: 1 },
  transcript: { type: String, default: '' },
  ...publishSchemaFields,
}, { timestamps: true, versionKey: false });

export const DemoVideo = mongoose.models.DemoVideo ?? mongoose.model('DemoVideo', schema);
