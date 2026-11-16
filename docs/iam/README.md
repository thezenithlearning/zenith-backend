# Local dashboard S3 AccessDenied

The application admin role and AWS IAM permissions are separate. The reported
principal `arn:aws:iam::884917354777:user/zenith-local-dev` is missing an identity
policy allowing writes to `zenith-media-prod`.

## Apply the prepared identity policy

Sign into AWS account `884917354777` using an identity authorized to manage IAM:

1. Open IAM > Users > zenith-local-dev > Permissions.
2. Choose Add permissions > Create inline policy > JSON.
3. Paste `zenith-local-dev-media.json` from this directory.
4. Review and create it as `ZenithMediaDashboardAccess`.
5. Retry the image upload after IAM changes have propagated.

The policy grants object reads, uploads, deletes, and multipart operations only
inside `zenith-media-prod`, plus listing that bucket for existence checks. It does
not make the bucket public or grant IAM, bucket-policy, or other-bucket access.
The application uses AES256/SSE-S3 for uploads; this policy grants no KMS access.

Alternatively, with AWS CLI installed and an IAM administrator profile, run from
this backend directory (replace `YOUR_IAM_ADMIN_PROFILE` with your profile):

```powershell
aws iam put-user-policy --user-name zenith-local-dev --policy-name ZenithMediaDashboardAccess --policy-document file://docs/iam/zenith-local-dev-media.json --profile YOUR_IAM_ADMIN_PROFILE
```

Do not run this command with the limited application credentials unless that
identity is separately authorized to manage IAM. No access keys or passwords need
to change for an attached policy to take effect. This file is a prepared policy;
it has not been applied automatically.

If the same denial remains, check the principal and bucket in the latest AWS error.
Explicit denies in a permissions boundary, organization policy, or bucket policy
can still block requests even after an identity policy allows them.

Reference: https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html
