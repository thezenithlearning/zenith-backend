import mongoose, { Schema, type Document, type Model } from 'mongoose';
import type { IUploadedFile } from '../../types/uploaded-file.type.js';
import { publishSchemaFields, type PublishStatus } from '../../utils/publishing.js';
import { ResourceAttachmentSchema, type IResourceAttachment } from '../../utils/resourceAttachments.js';

export interface IMindMap extends Document {
  title: string;
  slug: string;
  description: string;
  category: mongoose.Types.ObjectId;
  /** Chapter or topic the map covers, e.g. "Kinematics". */
  topic: string;
  /** The mind map itself: an image (PNG/JPG/WEBP) or a PDF. */
  file: IUploadedFile;
  /** Extra files: notes, practice sheet, answers… */
  attachments: IResourceAttachment[];
  keywords: string[];
  seoTitle: string;
  seoDescription: string;
  accessCount: number;
  status: PublishStatus;
  publishAt: Date | null;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const FileSchema = new Schema<IUploadedFile>(
  {
    url: { type: String, required: true, trim: true },
    storageKey: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true, trim: true },
    originalName: { type: String, required: true, trim: true },
    size: { type: Number, required: true, min: 0 },
    extension: { type: String, required: true, trim: true, lowercase: true },
    uploadedAt: { type: Date, required: true, default: Date.now },
    etag: { type: String, trim: true },
    width: { type: Number, min: 0 },
    height: { type: Number, min: 0 },
    pages: { type: Number, min: 0 },
  },
  { _id: false },
);

const MindMapSchema = new Schema<IMindMap>(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    slug: { type: String, required: true, unique: true, index: true },
    description: { type: String, default: '', trim: true, maxlength: 20000 },
    category: {
      type: Schema.Types.ObjectId,
      ref: 'CourseCategory',
      required: true,
      index: true,
    },
    topic: { type: String, default: '', trim: true, maxlength: 150 },
    file: { type: FileSchema, required: true },
    attachments: { type: [ResourceAttachmentSchema], default: [] },
    keywords: { type: [String], default: [] },
    seoTitle: { type: String, default: '', trim: true, maxlength: 200 },
    seoDescription: { type: String, default: '', trim: true, maxlength: 400 },
    accessCount: { type: Number, default: 0 },
    ...publishSchemaFields,
  },
  { timestamps: true, versionKey: false },
);

MindMapSchema.index({ status: 1, category: 1, publishedAt: -1 });

export const MindMap: Model<IMindMap> =
  (mongoose.models.MindMap as Model<IMindMap> | undefined) ??
  mongoose.model<IMindMap>('MindMap', MindMapSchema);
