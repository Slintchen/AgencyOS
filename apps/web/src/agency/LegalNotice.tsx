import compatible from "./assets/agency-compatible.svg?url";

/** Wording required by the Triangle Agency Third Party Publishing License, §§ 3, 5 and 6. */
export function LegalNotice() {
  return (
    <div className="legal">
      <img src={compatible} width={150} height={44} alt="Agency Compatible" />
      <p lang="en">
        AgencyOS is an independent production by Slintchen and is not affiliated with Triangle
        Agency or Haunted Table, LLC. It is published under the Triangle Agency Third Party License.
        <b>Triangle Agency is copyright Haunted Table, LLC.</b>
      </p>
    </div>
  );
}
